import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizePhone } from './phone-store.js';

// each business is one json file you can open and read: data/clients/<id>.json
const DIR = join(process.cwd(), 'data', 'clients');

function newId() {
  return 'c_' + Math.random().toString(36).slice(2, 10);
}

/**
 * save (or overwrite) a business's scraped content and config
 * merges onto any existing record so re-crawling a site doesn't wipe its phone setup
 * @param {object} record
 * @param {string} [record.clientId] - reuse an existing id, or leave blank to mint a new one
 * @param {string} record.business - business display name
 * @param {string} record.url - the crawled site
 * @param {string} record.content - the joined page text
 * @param {string[]} record.pages - urls that were read
 * @returns {Promise<object>} the saved record
 */
export async function saveClient({ clientId, business, url, content, pages }) {
  await mkdir(DIR, { recursive: true });
  const id = clientId || newId();
  const existing = (await loadClient(id)) || {};
  const record = {
    ...existing,
    clientId: id,
    business,
    url,
    pages,
    content,
    updatedAt: new Date().toISOString(),
  };
  await writeFile(join(DIR, `${id}.json`), JSON.stringify(record, null, 2));
  return record;
}

/**
 * merge a partial update (e.g. telephony fields) onto an existing business record
 * @param {string} clientId - business to update
 * @param {object} patch - fields to merge in
 * @returns {Promise<object|null>} the updated record, or null if the business doesn't exist
 */
export async function updateClient(clientId, patch) {
  const existing = await loadClient(clientId);
  if (!existing) return null;
  const record = { ...existing, ...patch, clientId, updatedAt: new Date().toISOString() };
  await writeFile(join(DIR, `${clientId}.json`), JSON.stringify(record, null, 2));
  return record;
}

/**
 * load one business by id
 * @param {string} clientId - business to load
 * @returns {Promise<object|null>} the record, or null if we don't have it
 */
export async function loadClient(clientId) {
  try {
    return JSON.parse(await readFile(join(DIR, `${clientId}.json`), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * list every stored business id
 * @returns {Promise<string[]>} the client ids
 */
export async function listClients() {
  try {
    const files = await readdir(DIR);
    return files.filter((file) => file.endsWith('.json')).map((file) => file.replace(/\.json$/, ''));
  } catch {
    return [];
  }
}

/**
 * find the business whose twilio number matches the dialed/texted number
 * this is the tenant key, it is how an inbound call or text is routed to the right business
 * @param {string} twilioNumber - the number that was called or texted
 * @returns {Promise<object|null>} the matching business record, or null
 */
export async function businessForNumber(twilioNumber) {
  const target = normalizePhone(twilioNumber);
  if (!target) return null;
  for (const id of await listClients()) {
    const client = await loadClient(id);
    if (client?.twilioNumber && normalizePhone(client.twilioNumber) === target) return client;
  }
  return null;
}

/**
 * same lookup as businessForNumber but returns just the clientId
 * @param {string} twilioNumber - the number that was called or texted
 * @returns {Promise<string|null>} the clientId, or null
 */
export async function clientIdForNumber(twilioNumber) {
  return (await businessForNumber(twilioNumber))?.clientId || null;
}
