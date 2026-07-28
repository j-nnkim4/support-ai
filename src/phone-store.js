import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// all telephony state lives under data/ alongside the client files (gitignored)
const DATA = join(process.cwd(), 'data');
const OPTOUTS = join(DATA, 'optouts.json');
const SEEN = join(DATA, 'seen-sids.json');
const THREADS = join(DATA, 'threads');

const THREAD_TTL_MS = 6 * 60 * 60 * 1000; // a new call after 6h of silence starts a fresh conversation
const SEEN_TTL_MS = 24 * 60 * 60 * 1000; // remember handled message ids for a day so twilio retries get dropped
const MAX_TURNS = 10; // cap on how much conversation history we feed the model

/**
 * normalize a phone number to e.164 (+1XXXXXXXXXX for us numbers)
 * shared by the store and telephony so both compare numbers the same way
 * @param {string} input - a phone number in any format
 * @returns {string} the e.164 form, or "" if there was nothing to parse
 */
export function normalizePhone(input) {
  if (!input) return '';
  const str = String(input).trim();
  if (str.startsWith('+')) return '+' + str.slice(1).replace(/\D/g, '');
  const digits = str.replace(/\D/g, '');
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  return '+' + digits;
}

// never auto-text before 8am or after 9pm in the business's local time
// this is a hard legal line (tcpa: up to $500 per message) and twilio will NOT enforce it for you, so we do it here
export function withinQuietHours(timezone = 'America/Los_Angeles') {
  try {
    const hour = Number(
      new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: timezone }).format(new Date()),
    );
    return hour >= 8 && hour < 21;
  } catch {
    return true; // unknown timezone -> don't block the send
  }
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}
async function writeJson(path, obj) {
  await mkdir(DATA, { recursive: true });
  await writeFile(path, JSON.stringify(obj, null, 2));
}

// opt-outs (per business)
// we keep our OWN copy even though twilio also blocklists, so the ai worker never
// wastes a claude call (or a text) on a number that already said STOP

export async function markOptedOut(clientId, phone) {
  const all = await readJson(OPTOUTS, {});
  const set = new Set(all[clientId] || []);
  set.add(normalizePhone(phone));
  all[clientId] = [...set];
  await writeJson(OPTOUTS, all);
}
export async function clearOptOut(clientId, phone) {
  const all = await readJson(OPTOUTS, {});
  all[clientId] = (all[clientId] || []).filter((p) => p !== normalizePhone(phone));
  await writeJson(OPTOUTS, all);
}
export async function isOptedOut(clientId, phone) {
  const all = await readJson(OPTOUTS, {});
  return (all[clientId] || []).includes(normalizePhone(phone));
}

// idempotency: drop duplicate inbound webhooks (twilio delivers at-least-once)

export async function seenMessageSid(sid) {
  if (!sid) return false;
  const now = Date.now();
  const seen = await readJson(SEEN, {});
  for (const [storedSid, timestamp] of Object.entries(seen)) if (now - timestamp > SEEN_TTL_MS) delete seen[storedSid];
  if (seen[sid]) return true;
  seen[sid] = now;
  await writeJson(SEEN, seen);
  return false;
}

// per-caller conversation threads (key = `${twilioNumber}:${caller}`)

function threadFile(key) {
  return join(THREADS, encodeURIComponent(key) + '.json');
}

/**
 * load a thread, and if it has gone stale past the ttl treat it as a brand-new conversation
 * @param {string} key - the `${twilioNumber}:${caller}` thread key
 * @returns {Promise<{mode: string, messages: Array}>} the thread
 */
export async function loadThread(key) {
  const thread = await readJson(threadFile(key), null);
  if (!thread || Date.now() - new Date(thread.updatedAt).getTime() > THREAD_TTL_MS) {
    return { mode: 'ai', messages: [] };
  }
  return thread;
}
export async function saveTurn(key, userText, aiText) {
  await mkdir(THREADS, { recursive: true });
  const thread = await loadThread(key);
  thread.messages.push({ role: 'user', content: userText }, { role: 'assistant', content: aiText });
  if (thread.messages.length > MAX_TURNS) thread.messages = thread.messages.slice(-MAX_TURNS);
  thread.updatedAt = new Date().toISOString();
  await writeFile(threadFile(key), JSON.stringify(thread, null, 2));
}
export async function setThreadMode(key, mode) {
  await mkdir(THREADS, { recursive: true });
  const thread = await loadThread(key);
  thread.mode = mode;
  thread.updatedAt = new Date().toISOString();
  await writeFile(threadFile(key), JSON.stringify(thread, null, 2));
}
export async function startThread(key) {
  await mkdir(THREADS, { recursive: true });
  await writeFile(threadFile(key), JSON.stringify({ mode: 'ai', messages: [], updatedAt: new Date().toISOString() }, null, 2));
}
