import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { crawlSite } from './crawl.js';
import { answerQuestion } from './answer.js';
import { saveClient, loadClient, listClients } from './store.js';
import { registerTelephonyRoutes } from './telephony.js';
import { registerReactivationRoutes } from './reactivation.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.json({ limit: '1mb' }));
// twilio posts x-www-form-urlencoded, without this req.body comes through empty on every voice/sms webhook
app.use(express.urlencoded({ extended: false }));

// the widget loads on a client's own domain, so its calls to us are cross-origin, allow them
// (no secrets go back, only answers built from the client's own content)
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'content-type');
  res.header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.static(join(__dirname, '..', 'public')));

// onboard a business: crawl its site, store the content, hand back a clientId
app.post('/api/ingest', async (req, res) => {
  try {
    const { url } = req.body || {};
    if (!url) return res.status(400).json({ error: 'Please provide a website URL.' });
    const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const { pages, content } = await crawlSite(target);
    if (!content || content.length < 200) {
      return res.status(422).json({ error: "Couldn't read enough text from that site." });
    }
    const business = new URL(target).hostname.replace(/^www\./, '');
    const record = await saveClient({ business, url: target, content, pages });
    res.json({ clientId: record.clientId, business: record.business, pages: record.pages, chars: content.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// the chat widget calls this: answer a customer question for a stored business
app.post('/api/ask', async (req, res) => {
  try {
    const { clientId, question } = req.body || {};
    if (!clientId || !question) {
      return res.status(400).json({ error: 'clientId and question are required.' });
    }
    const client = await loadClient(clientId);
    if (!client) return res.status(404).json({ error: 'Unknown business - ingest the site first.' });
    const answer = await answerQuestion({ business: client.business, siteText: client.content, question });
    res.json({ answer });
  } catch (e) {
    const missingKey = /api[_ -]?key|authentication|ANTHROPIC|credentials/i.test(e.message);
    res.status(500).json({
      error: missingKey
        ? 'Anthropic API key not set yet - add ANTHROPIC_API_KEY to the .env file.'
        : e.message,
    });
  }
});

// quick health/inventory check
app.get('/api/clients', async (_req, res) => {
  res.json({ clients: await listClients() });
});

// missed-call text-back plus 2-way ai sms (the twilio voice/sms webhooks)
registerTelephonyRoutes(app);

// dead-lead reactivation campaigns plus the dashboard (/reactivation.html)
registerReactivationRoutes(app);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n  support ai is running`);
  console.log(`  open the chat demo ->  http://localhost:${PORT}\n`);
});
