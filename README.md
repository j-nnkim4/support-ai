# support ai: ai customer-support and missed-call recovery

a full-stack JavaScript platform that helps small businesses stop losing customers: it answers website
visitors and SMS conversations with AI grounded in the business's own content, and automatically texts back
missed phone calls so leads don't slip away.

> **stack:**\
> `Node.js`\
> `Express`\
> `Anthropic Claude API`\
> `Twilio` (voice + SMS webhooks)\
> `Vanilla JS` (a shadow-DOM embeddable widget)\
> `file-based storage`

## what it does
- **embeddable website chat widget** - one `<script>` line drops a chat bubble onto any site, isolated in a
  Shadow DOM so it never clashes with the host page. it answers visitor questions from that business's own
  content and is built not to invent facts.
- **missed-call text-back + 2-way AI SMS** - Twilio voice webhooks catch a missed call and instantly text
  the caller, then the AI handles the SMS conversation and hands hot leads off to the owner.
- **consent-gated lead reactivation** - SMS campaigns with a live results dashboard (replies -> kept
  appointments), a hard consent gate, STOP opt-out, quiet-hours enforcement, and US A2P-10DLC awareness.

## engineering notes
- real third-party API integration (LLM + telephony), webhook handling with **signature validation**, async
  processing, and **idempotency / retry de-duplication**.
- multi-tenant data design, a **cross-origin embeddable widget** (CORS + Shadow DOM), CLI tooling, and
  real-world **compliance / consent logic**.
- clean, documented, dependency-light code that boots safely **without credentials**.

## run it locally
```bash
npm install
cp .env.example .env     # add your Anthropic key (Twilio optional)
npm start                # http://localhost:3000
```

## layout
- `src/server.js` - Express backend and routes
- `src/answer.js` - grounded LLM responses (web + SMS)
- `src/crawl.js` / `src/extract.js` - site ingestion
- `src/telephony.js` - Twilio voice + SMS webhooks (missed-call text-back, 2-way AI SMS)
- `src/reactivation.js` - consent-gated SMS campaigns + tracking
- `public/widget.js` - the embeddable Shadow-DOM chat widget

> the Anthropic API key stays on the backend and is never exposed to the browser or the embedded widget - a client page only ever calls the server's `/api/ask` endpoint with its `clientId`.
