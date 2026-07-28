import 'dotenv/config';
import { updateClient, loadClient } from '../src/store.js';
import { normalizePhone } from '../src/phone-store.js';

/*
 * configure missed-call text-back for a business you've already onboarded
 *
 *   npm run setup-phone -- --client c_xxxx --twilio +1206... --owner +1509... \
 *       [--mode forward|redial] [--tz America/Los_Angeles] [--message "..."] [--mgs MGxxxx]
 *
 * - --twilio : the twilio number you bought for this business (their new line / forward target)
 * - --owner  : the owner's real phone, where calls ring and where leads get handed off, never shown to callers
 * - --mode   : forward = carrier forwards missed calls to twilio (default); redial = twilio is the main line
 */

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : def;
}

const clientId = arg('client');
const twilioNumber = arg('twilio');
const ownerPhone = arg('owner');
const voiceMode = arg('mode', 'forward');
const timezone = arg('tz', 'America/Los_Angeles');
const messagingServiceSid = arg('mgs');
const textBackMessage = arg('message');

if (!clientId || !twilioNumber || !ownerPhone) {
  console.error('Usage: npm run setup-phone -- --client c_xxxx --twilio +1... --owner +1... [--mode forward|redial] [--tz America/Los_Angeles] [--message "..."] [--mgs MGxxxx]');
  process.exit(1);
}

const existing = await loadClient(clientId);
if (!existing) {
  console.error(`\n  no business with id ${clientId}. onboard its website first:  npm run onboard -- <url>\n`);
  process.exit(1);
}

const patch = {
  twilioNumber: normalizePhone(twilioNumber),
  ownerPhone: normalizePhone(ownerPhone),
  voiceMode,
  timezone,
};
if (messagingServiceSid) patch.messagingServiceSid = messagingServiceSid;
if (textBackMessage) patch.textBackMessage = textBackMessage;

const record = await updateClient(clientId, patch);

console.log(`\n  phone configured for ${record.business} (${clientId})`);
console.log(`     twilio number: ${record.twilioNumber}   ->   rings owner: ${record.ownerPhone}`);
console.log(`     mode: ${record.voiceMode}   -   quiet-hours tz: ${record.timezone}`);
console.log(`     text-back: "${record.textBackMessage || '(default message)'}"\n`);

console.log('  in the twilio console, point this number at your server:');
console.log(`     voice  ->  "A CALL COMES IN"  ->  POST  <your-url>/voice/incoming`);
console.log(`     messaging  ->  "A MESSAGE COMES IN"  ->  POST  <your-url>/sms/incoming\n`);

if (record.voiceMode === 'forward') {
  console.log('  then have the CLIENT set conditional call-forwarding on their phone so missed calls reach twilio:');
  console.log(`     AT&T / T-Mobile (GSM):  no-answer **61*${record.twilioNumber}#  -  busy **67*${record.twilioNumber}#   (undo: ##61# / ##67#)`);
  console.log(`     Verizon:                no-answer *71${record.twilioNumber}   (busy+no-answer)   (undo: *73)`);
  console.log('     use CONDITIONAL forwarding (not *72 / **21*) so answered calls still ring their phone.\n');
}
