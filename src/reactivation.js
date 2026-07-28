import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { loadClient } from './store.js';
import { sendSms } from './sms-send.js';
import { isOptedOut, withinQuietHours, normalizePhone } from './phone-store.js';

// LEGAL - READ THIS. reactivation texts to old/dormant leads are MARKETING and require documented
// prior express WRITTEN consent (TCPA: $500-$1,500 per text, no proof of harm needed; an old "inquiry"
// is NOT consent). this engine therefore REFUSES to text any lead with no recorded consent source, and
// BLOCKS washington-area-code numbers by default (WA CEMA is near-strict-liability and names whoever
// "assists in transmission", i.e. you, personally). lead with missed-call text-back instead (the inbound
// call is the consent). only run reactivation on consented lists, after a TCPA attorney reviews your
// message and consent flow. this is engineering, not legal advice.

const DIR = join(process.cwd(), 'data', 'campaigns');

// washington area codes, blocked by default (WA CEMA: $500/text plus the consumer protection act, no
// established-business-relationship defense, and liability attaches to the sender personally)
const WA_AREA_CODES = new Set(['206', '253', '360', '425', '509', '564']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
const newId = () => 'rc_' + Math.random().toString(36).slice(2, 10);

// fill {name} and {business} placeholders in a campaign message
function render(template, name, business) {
  return String(template)
    .replace(/\{name\}/gi, name || 'there')
    .replace(/\{business\}/gi, business || 'us');
}

// is this an e.164 number in a washington area code
function isWaNumber(e164) {
  const match = /^\+1(\d{3})/.exec(e164 || '');
  return match ? WA_AREA_CODES.has(match[1]) : false;
}

// csv intake (also reads the consent columns)

function splitCsvLine(line) {
  const out = [];
  let current = '';
  let inQuotes = false;
  for (const char of line) {
    if (char === '"') inQuotes = !inQuotes;
    else if (char === ',' && !inQuotes) {
      out.push(current);
      current = '';
    } else current += char;
  }
  out.push(current);
  return out.map((s) => s.trim());
}

/**
 * parse a csv into [{name, phone, consentSource, consentDate}]
 * expected columns: name, phone, consent (how/where they opted in), consent_date
 * a lead with no consent value is still parsed but the consent gate below will BLOCK it from ever sending
 * @param {string} text - raw csv text
 * @returns {Array<{name: string, phone: string, consentSource: string, consentDate: string}>} parsed leads
 */
export function parseLeadsCsv(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  let nameIdx = 0;
  let phoneIdx = 1;
  let consentIdx = 2;
  let dateIdx = 3;
  let start = 0;
  if (/name|phone|mobile|cell|number|consent|opt|date/i.test(lines[0])) {
    const cols = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
    const find = (re) => cols.findIndex((c) => re.test(c));
    const nameCol = find(/name/);
    const phoneCol = find(/phone|mobile|cell|number/);
    const consentCol = find(/consent|opt[\s_-]?in/);
    const dateCol = find(/consent[\s_-]?date|opt[\s_-]?in[\s_-]?date|date/);
    if (nameCol >= 0) nameIdx = nameCol;
    if (phoneCol >= 0) phoneIdx = phoneCol;
    consentIdx = consentCol;
    dateIdx = dateCol;
    start = 1;
  }
  const out = [];
  for (let i = start; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const phone = normalizePhone(cols[phoneIdx] || '');
    if (phone.replace(/\D/g, '').length < 11) continue;
    out.push({
      name: (cols[nameIdx] || '').replace(/^"|"$/g, '').trim() || 'there',
      phone,
      consentSource: consentIdx >= 0 ? (cols[consentIdx] || '').trim() : '',
      consentDate: dateIdx >= 0 ? (cols[dateIdx] || '').trim() : '',
    });
  }
  return out;
}

// campaign storage

async function saveCampaign(campaign) {
  await mkdir(DIR, { recursive: true });
  await writeFile(join(DIR, `${campaign.campaignId}.json`), JSON.stringify(campaign, null, 2));
  return campaign;
}
export async function loadCampaign(id) {
  try {
    return JSON.parse(await readFile(join(DIR, `${id}.json`), 'utf8'));
  } catch {
    return null;
  }
}
async function allCampaignIds() {
  try {
    return (await readdir(DIR)).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  } catch {
    return [];
  }
}

/**
 * create a campaign
 * there is intentionally NO promotional default message, you must set an explicit client-approved one
 * (and you really should have a TCPA attorney bless it before any reactivation send)
 * @param {object} args
 * @param {string} args.clientId - business the campaign belongs to
 * @param {string} [args.message] - the client-approved text to send
 * @returns {Promise<object>} the new campaign
 */
export async function createCampaign({ clientId, message }) {
  const client = await loadClient(clientId);
  if (!client) throw new Error(`No business with id ${clientId} - onboard its website first.`);
  return saveCampaign({
    campaignId: newId(),
    clientId,
    business: client.business,
    message: (message || '').trim(),
    createdAt: now(),
    leads: [],
  });
}

/**
 * add leads to a campaign, deduped by phone
 * classifies each: 'pending' only if it has a consent source AND is not a washington number
 * @param {string} campaignId - campaign to add to
 * @param {Array} leads - parsed leads from parseLeadsCsv
 * @returns {Promise<object>} how many were added plus the current counts
 */
export async function addLeads(campaignId, leads) {
  const campaign = await loadCampaign(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const seen = new Set(campaign.leads.map((lead) => lead.phone));
  let added = 0;
  for (const { name, phone, consentSource, consentDate } of leads) {
    const normalized = normalizePhone(phone);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    let status = 'pending';
    if (!consentSource) status = 'blocked_no_consent';
    else if (isWaNumber(normalized)) status = 'blocked_wa';
    campaign.leads.push({ name: name || 'there', phone: normalized, consentSource: consentSource || '', consentDate: consentDate || '', status });
    added++;
  }
  await saveCampaign(campaign);
  return { added, total: campaign.leads.length, ...counts(campaign) };
}

function counts(campaign) {
  const countByStatus = (status) => campaign.leads.filter((lead) => lead.status === status).length;
  return {
    sendable: countByStatus('pending'),
    blockedNoConsent: countByStatus('blocked_no_consent'),
    blockedWa: countByStatus('blocked_wa'),
  };
}

export function statsOf(campaign) {
  const countByStatus = (status) => campaign.leads.filter((lead) => lead.status === status).length;
  const advanced = ['replied', 'hot', 'booked'];
  return {
    leads: campaign.leads.length,
    pending: countByStatus('pending'),
    sent: campaign.leads.filter((lead) => ['sent', ...advanced].includes(lead.status)).length,
    replied: campaign.leads.filter((lead) => advanced.includes(lead.status)).length,
    hot: countByStatus('hot'),
    booked: countByStatus('booked'),
    optedOut: countByStatus('opted_out'),
    failed: countByStatus('failed'),
    blockedNoConsent: countByStatus('blocked_no_consent'),
    blockedWa: countByStatus('blocked_wa'),
  };
}

// sending (consent-gated)

/**
 * send the opening text, ONLY to consented, non-washington, non-opted-out leads
 * refuses to run without an explicit message set
 * @param {string} campaignId - campaign to send
 * @param {object} [opts]
 * @param {number} [opts.limit] - most texts to send this run
 * @param {number} [opts.delayMs] - pause between sends to stay under rate limits
 * @returns {Promise<object>} sent/failed counts plus what's left
 */
export async function sendCampaign(campaignId, { limit = 25, delayMs = 1100 } = {}) {
  const campaign = await loadCampaign(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  if (!campaign.message) {
    throw new Error('No message set. Set an explicit, client-approved message (--message) - there is no promotional default, by design.');
  }
  const client = await loadClient(campaign.clientId);
  if (!client) throw new Error('Business not found.');
  if (!client.twilioNumber) throw new Error('This business has no Twilio number yet - run `npm run setup-phone` first.');
  if (!withinQuietHours(client.timezone)) return { skipped: 'quiet-hours (8am-9pm local only)', sent: 0, failed: 0, ...counts(campaign) };

  let sent = 0;
  let failed = 0;
  for (const lead of campaign.leads) {
    if (sent >= limit) break;
    if (lead.status !== 'pending') continue; // consent gate: only consented, non-wa leads ever reach here
    if (await isOptedOut(campaign.clientId, lead.phone)) {
      lead.status = 'opted_out';
      continue;
    }
    try {
      await sendSms({
        businessNumber: client.twilioNumber,
        messagingServiceSid: client.messagingServiceSid,
        to: lead.phone,
        body: render(campaign.message, lead.name, campaign.business),
        clientId: campaign.clientId,
      });
      lead.status = 'sent';
      lead.sentAt = now();
      sent++;
    } catch (e) {
      lead.status = 'failed';
      lead.error = e.message;
      failed++;
    }
    await saveCampaign(campaign);
    if (sent < limit) await sleep(delayMs);
  }
  return { sent, failed, remaining: campaign.leads.filter((lead) => lead.status === 'pending').length, ...counts(campaign) };
}

// tracking (called by the inbound-sms handler)

/**
 * a lead texted back: mark them replied, and 'hot' if they showed booking intent
 * never downgrades an already-booked lead
 * @param {string} clientId - business the reply came in on
 * @param {string} fromPhone - the number that replied
 * @param {object} [opts]
 * @param {boolean} [opts.bookingIntent] - true if the reply looked like a booking/quote/urgent ask
 */
export async function recordInbound(clientId, fromPhone, { bookingIntent } = {}) {
  const phone = normalizePhone(fromPhone);
  for (const id of await allCampaignIds()) {
    const campaign = await loadCampaign(id);
    if (!campaign || campaign.clientId !== clientId) continue;
    const lead = campaign.leads.find((lead) => lead.phone === phone);
    if (!lead) continue;
    if (lead.status === 'booked') return;
    if (['pending', 'sent', 'failed'].includes(lead.status)) {
      lead.status = 'replied';
      lead.repliedAt = lead.repliedAt || now();
    }
    if (bookingIntent) {
      lead.status = 'hot';
      lead.hotAt = lead.hotAt || now();
    }
    await saveCampaign(campaign);
    return;
  }
}

/**
 * mark an owner-confirmed KEPT appointment (a no-show never counts) - this is the billing artifact
 * @param {string} campaignId - campaign the lead is in
 * @param {string} phone - the lead's number
 * @returns {Promise<object|null>} refreshed stats, or null if the lead wasn't found
 */
export async function markBooked(campaignId, phone) {
  const campaign = await loadCampaign(campaignId);
  if (!campaign) return null;
  const lead = campaign.leads.find((lead) => lead.phone === normalizePhone(phone));
  if (!lead) return null;
  lead.status = 'booked';
  lead.bookedAt = now();
  await saveCampaign(campaign);
  return statsOf(campaign);
}

// dashboard api

export function registerReactivationRoutes(app) {
  app.get('/api/reactivation/campaigns', async (_req, res) => {
    const out = [];
    for (const id of await allCampaignIds()) {
      const campaign = await loadCampaign(id);
      if (campaign) out.push({ campaignId: campaign.campaignId, clientId: campaign.clientId, business: campaign.business, createdAt: campaign.createdAt, stats: statsOf(campaign) });
    }
    out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    res.json({ campaigns: out });
  });

  app.get('/api/reactivation/campaigns/:id', async (req, res) => {
    const campaign = await loadCampaign(req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
    res.json({ ...campaign, stats: statsOf(campaign) });
  });

  app.post('/api/reactivation/campaigns/:id/booked', async (req, res) => {
    const stats = await markBooked(req.params.id, (req.body || {}).phone);
    if (!stats) return res.status(404).json({ error: 'Lead not found.' });
    res.json({ ok: true, stats });
  });
}
