# deployment

the app runs locally on `localhost`. to host the backend publicly, deploy it to any Node host. these notes
use [Render](https://render.com) (the free tier works), but Railway, Fly.io, or similar are fine. the
repo includes a `render.yaml` blueprint that Render auto-detects

## prerequisites
- a Node host account (e.g. Render)
- an `ANTHROPIC_API_KEY`, set as an environment variable, never committed to the repo

## steps (Render)
1. push the repo to GitHub.
2. on Render: **New -> Web Service -> connect the repo.** it reads `render.yaml` automatically.
3. under **Environment**, add `ANTHROPIC_API_KEY` (plus the Twilio variables if you're using the voice/SMS
   features), then save.
4. Render builds and serves a public url, e.g. `https://your-app.onrender.com`.
5. the embeddable widget then loads from that origin:
   ```html
   <script src="https://your-app.onrender.com/widget.js" data-client-id="c_xxxx" defer></script>
   ```

## notes
- **free-tier cold starts:** Render's free instances sleep after ~15 minutes idle, so the first request
  after idle takes ~30s to wake. a paid instance stays warm
- **storage:** business records are stored as JSON files under `data/`. on ephemeral/free hosting these
  reset on redeploy, so swap `store.js` for a hosted database (e.g. Postgres) for persistence. the storage
  layer is isolated to that one module, so nothing else changes
- **environment variables:** see `.env.example` for the full list. `MODEL=claude-haiku-4-5` is the
  cheapest/fastest option and is recommended for the SMS path
