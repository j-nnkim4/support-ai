import twilio from 'twilio';
import { markOptedOut, normalizePhone } from './phone-store.js';

// one shared, tested path for sending a text, used by both the live bot and the reactivation campaigns
// lazy client so the server still boots (and the widget still works) with no twilio creds set
let restClient;
function getRestClient() {
  if (!restClient) {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    if (!sid || !token) throw new Error('Twilio not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN).');
    restClient = twilio(sid, token);
  }
  return restClient;
}

/**
 * send one sms
 * prefers a messaging service if the business has one set, otherwise sends from its plain twilio number
 * @param {object} args
 * @param {string} args.businessNumber - the business's twilio number to send from
 * @param {string} [args.messagingServiceSid] - use this messaging service instead of a from number
 * @param {string} args.to - recipient number
 * @param {string} args.body - message text (trimmed to 600 chars)
 * @param {string} [args.clientId] - business id, used to record an opt-out if twilio rejects the send
 * @returns {Promise<object|undefined>} the twilio message, or undefined if the recipient had opted out
 */
export async function sendSms({ businessNumber, messagingServiceSid, to, body, clientId }) {
  const opts = { to: normalizePhone(to), body: String(body).slice(0, 600) };
  if (messagingServiceSid) opts.messagingServiceSid = messagingServiceSid;
  else opts.from = normalizePhone(businessNumber);
  if (process.env.SMS_STATUS_CALLBACK_URL) opts.statusCallback = process.env.SMS_STATUS_CALLBACK_URL;
  try {
    return await getRestClient().messages.create(opts);
  } catch (e) {
    if (e.code === 21610 && clientId) await markOptedOut(clientId, to); // recipient already opted out, remember it
    else throw e;
  }
}
