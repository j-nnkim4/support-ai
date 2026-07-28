import twilio from 'twilio';
import { answerQuestion } from './answer.js';
import { businessForNumber, clientIdForNumber } from './store.js';
import {
  markOptedOut,
  clearOptOut,
  isOptedOut,
  seenMessageSid,
  loadThread,
  saveTurn,
  setThreadMode,
  startThread,
  withinQuietHours,
  normalizePhone,
} from './phone-store.js';
import { sendSms } from './sms-send.js';
import { recordInbound } from './reactivation.js';

const { VoiceResponse, MessagingResponse } = twilio.twiml;
const MISSED = ['no-answer', 'busy', 'failed', 'canceled'];

// when to stop the bot and pull in the human owner (this also flags a reactivation lead as "hot")
const HUMAN_INTENT = /\b(book|booking|schedule|appointment|quote|estimate|emergency|flooding|no heat|gas leak|urgent|asap|speak|talk to|human|someone|call me)\b/i;
const NO_ANSWER = /don'?t have (that|this|the)|contact (the|them|us|the business)|reach out|i'?m not sure/i;
function needsHuman(userText, aiText) {
  return HUMAN_INTENT.test(userText || '') || NO_ANSWER.test(aiText || '');
}

function defaultTextBack(business) {
  return (
    `Sorry we missed your call to ${business}! Reply here and our assistant can help right away. ` +
    `Reply STOP to opt out.`
  );
}

// a confirmed missed call -> text the caller back (shared by both voice topologies)
async function handleMiss({ caller, business }) {
  if (!business) return;
  if (await isOptedOut(business.clientId, caller)) return;
  if (!withinQuietHours(business.timezone)) return; // outside 8am-9pm local: skip, don't risk a fine
  await startThread(`${normalizePhone(business.twilioNumber)}:${normalizePhone(caller)}`);
  await sendSms({
    businessNumber: business.twilioNumber,
    messagingServiceSid: business.messagingServiceSid,
    to: caller,
    body: business.textBackMessage || defaultTextBack(business.business),
    clientId: business.clientId,
  });
}

// the 2-way ai loop, run AFTER we've acked twilio so a slow model call can't trip a webhook retry
async function handleInboundSms({ to, from, body }) {
  const business = await businessForNumber(to);
  if (!business) return;
  if (await isOptedOut(business.clientId, from)) return;

  // count the reply against any reactivation campaign first, so tracking still holds even if the model errors
  await recordInbound(business.clientId, from).catch(() => {});

  const key = `${normalizePhone(to)}:${normalizePhone(from)}`;
  const thread = await loadThread(key);
  if (thread.mode === 'human') return; // owner already took over this conversation

  const answer = await answerQuestion({
    business: business.business,
    siteText: business.content,
    question: body,
    history: thread.messages,
    channel: 'sms',
  });

  if (needsHuman(body, answer)) {
    await recordInbound(business.clientId, from, { bookingIntent: true }).catch(() => {});
    await setThreadMode(key, 'human');
    if (business.ownerPhone) {
      await sendSms({
        businessNumber: business.twilioNumber,
        messagingServiceSid: business.messagingServiceSid,
        to: business.ownerPhone,
        body: `New lead for ${business.business} from ${from}: "${body.slice(0, 120)}"`,
        clientId: business.clientId,
      }).catch(() => {});
    }
    await sendSms({
      businessNumber: business.twilioNumber,
      messagingServiceSid: business.messagingServiceSid,
      to: from,
      body: `Thanks! I've passed this to ${business.business} - they'll reach out shortly.`,
      clientId: business.clientId,
    });
    return;
  }

  await saveTurn(key, body, answer);
  await sendSms({
    businessNumber: business.twilioNumber,
    messagingServiceSid: business.messagingServiceSid,
    to: from,
    body: answer,
    clientId: business.clientId,
  });
}

/**
 * register the twilio voice and sms webhooks on the express app
 * bodies come in as x-www-form-urlencoded, so the caller has to mount express.urlencoded() first
 * @param {import('express').Express} app - the express app to attach the routes to
 */
export function registerTelephonyRoutes(app) {
  const guard = twilio.webhook({
    validate: process.env.NODE_ENV === 'production',
    ...(process.env.PUBLIC_BASE_URL
      ? { protocol: 'https', host: new URL(process.env.PUBLIC_BASE_URL).host }
      : {}),
  });

  // 1) an inbound call lands on the business's twilio number
  app.post('/voice/incoming', guard, async (req, res) => {
    const voice = new VoiceResponse();
    const business = await businessForNumber(req.body.To);
    if (!business) {
      voice.say('This number is not in service.');
      voice.hangup();
      return res.type('text/xml').send(voice.toString());
    }

    if (business.voiceMode === 'forward') {
      // topology a: the carrier already decided this was a miss -> text now, then take a short voicemail
      await handleMiss({ caller: req.body.From, business }).catch((e) => console.error('handleMiss:', e.message));
      voice.say(`Sorry we missed you at ${business.business}. We just sent you a text so we can help right away.`);
      voice.hangup();
    } else {
      // topology b: ring the owner, and the dial-status callback decides whether it was missed
      const dial = voice.dial({ answerOnBridge: true, timeout: 18, action: '/voice/dial-status', method: 'POST' });
      dial.number(normalizePhone(business.ownerPhone));
    }
    res.type('text/xml').send(voice.toString());
  });

  // 2) dial action callback (topology b): did the owner pick up?
  app.post('/voice/dial-status', guard, async (req, res) => {
    if (MISSED.includes(req.body.DialCallStatus)) {
      const business = await businessForNumber(req.body.To);
      await handleMiss({ caller: req.body.From, business }).catch((e) => console.error('handleMiss:', e.message));
    }
    const voice = new VoiceResponse();
    voice.hangup();
    res.type('text/xml').send(voice.toString());
  });

  // 3) inbound sms: ack instantly, then let the ai reply asynchronously
  app.post('/sms/incoming', guard, async (req, res) => {
    const { From, To, Body, MessageSid, OptOutType } = req.body;
    res.type('text/xml').send(new MessagingResponse().toString()); // empty <Response/> in under 500ms

    try {
      if (OptOutType) {
        const clientId = await clientIdForNumber(To);
        if (clientId && OptOutType === 'STOP') await markOptedOut(clientId, From);
        if (clientId && OptOutType === 'START') await clearOptOut(clientId, From);
        return;
      }
      if (await seenMessageSid(MessageSid)) return; // drop twilio's at-least-once retries
      await handleInboundSms({ to: To, from: From, body: Body });
    } catch (e) {
      console.error('inbound sms:', e.message);
    }
  });

  // 4) delivery receipts: surface carrier-filtered/blocked texts (30007/30008) instead of losing them silently
  app.post('/sms/status', guard, (req, res) => {
    const { MessageStatus, ErrorCode, To } = req.body;
    if (['failed', 'undelivered'].includes(MessageStatus)) {
      console.warn(`SMS to ${To} ${MessageStatus}${ErrorCode ? ` (code ${ErrorCode})` : ''}`);
    }
    res.sendStatus(204);
  });
}
