import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { createCampaign, addLeads, sendCampaign, parseLeadsCsv, statsOf, loadCampaign } from '../src/reactivation.js';

/*
 * run a CONSENTED lead reactivation campaign for a business you've onboarded
 *
 *   npm run reactivate -- --client c_xxxx --file leads.csv --message "..." [--send] [--limit 25]
 *
 * reactivation texts are MARKETING and need documented prior written consent. your csv must include a
 * consent column:  name,phone,consent,consent_date  - leads with no consent value are BLOCKED, and
 * washington numbers are blocked by default. have a TCPA attorney approve your message and consent flow first.
 */

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : def;
}
const has = (name) => process.argv.includes(`--${name}`);

const clientId = arg('client');
const file = arg('file');
const message = arg('message');
const limit = Number(arg('limit', '25'));

if (!clientId || !file) {
  console.error('Usage: npm run reactivate -- --client c_xxxx --file leads.csv --message "..." [--send] [--limit 25]');
  console.error('CSV columns: name,phone,consent,consent_date  (leads without consent are blocked)');
  process.exit(1);
}
if (has('send') && !message) {
  console.error('\n  --send requires --message "your client-approved text". there is no promotional default, by design.\n');
  process.exit(1);
}

try {
  const leads = parseLeadsCsv(await readFile(file, 'utf8'));
  if (!leads.length) throw new Error(`No valid rows found in ${file} (need at least name,phone).`);

  const campaign = await createCampaign({ clientId, message });
  const addResult = await addLeads(campaign.campaignId, leads);
  console.log(`\n  campaign ${campaign.campaignId} for ${campaign.business}`);
  console.log(`     loaded ${addResult.added} leads - ${addResult.sendable} sendable (consented), ${addResult.blockedNoConsent} blocked (no consent), ${addResult.blockedWa} blocked (WA).`);
  if (addResult.blockedNoConsent) console.log(`     ${addResult.blockedNoConsent} leads have no consent value and will NOT be texted. add a consent column.`);
  if (addResult.blockedWa) console.log(`     ${addResult.blockedWa} washington numbers blocked by default (WA CEMA). handle WA only with your attorney.`);

  if (has('send')) {
    if (!addResult.sendable) {
      console.log('\n  nothing to send - no consented, non-wa leads. (this is the consent gate doing its job.)\n');
    } else {
      console.log(`\n  texting up to ${limit} consented leads (rate-limited)...`);
      const sendResult = await sendCampaign(campaign.campaignId, { limit });
      if (sendResult.skipped) console.log(`  skipped: ${sendResult.skipped}`);
      else console.log(`  sent: ${sendResult.sent}  -  failed: ${sendResult.failed}  -  remaining sendable: ${sendResult.remaining}`);
      console.log('  stats:', statsOf(await loadCampaign(campaign.campaignId)));
    }
  } else {
    console.log('\n  (loaded only - add --send to text the consented leads.)');
  }
  const host = (process.env.SUPPORTAI_HOST || 'http://localhost:3000').replace(/\/$/, '');
  console.log(`\n  watch replies and kept appointments:  ${host}/reactivation.html\n`);
} catch (e) {
  if (/Twilio not configured/.test(e.message)) {
    console.error(`\n  ${e.message}\n    set TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN in .env to actually send.\n`);
  } else {
    console.error(`\n  ${e.message}\n`);
  }
  process.exit(1);
}
