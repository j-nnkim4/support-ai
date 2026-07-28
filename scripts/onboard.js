import 'dotenv/config';

/*
 * operator onboarding tool, your daily driver
 *
 *   npm run onboard -- <website-url> [--title "Help"] [--color "#2563eb"]
 *
 * it tells the running backend to crawl and store the business, then prints the
 * ready-to-paste embed snippet you hand the client. point it at your live server
 * by setting SUPPORTAI_HOST in .env (defaults to http://localhost:3000)
 */

const HOST = (process.env.SUPPORTAI_HOST || 'http://localhost:3000').replace(/\/$/, '');

function arg(flag) {
  const i = process.argv.indexOf(flag);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

const url = process.argv.slice(2).find((a) => !a.startsWith('--') && a !== arg('--title') && a !== arg('--color'));
const title = arg('--title');
const color = arg('--color');

if (!url) {
  console.error('Usage: npm run onboard -- <website-url> [--title "Help"] [--color "#2563eb"]');
  process.exit(1);
}

try {
  const response = await fetch(`${HOST}/api/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);

  const attrs = [
    `src="${HOST}/widget.js"`,
    `data-client-id="${data.clientId}"`,
    title ? `data-title="${title}"` : null,
    color ? `data-color="${color}"` : null,
    'defer',
  ].filter(Boolean);

  console.log(`\n  onboarded: ${data.business}`);
  console.log(`     pages read: ${data.pages.length}  -  content: ${data.chars.toLocaleString()} chars`);
  console.log(`     client id:  ${data.clientId}\n`);
  console.log(`  paste this ONE line into the bottom of the client's website (before </body>):\n`);
  console.log(`  <script ${attrs.join(' ')}></script>\n`);
  console.log(`  preview it now: ${HOST}/embed-demo.html?cid=${data.clientId}\n`);
} catch (e) {
  if (/fetch failed|ECONNREFUSED/i.test(e.message)) {
    console.error(`\n  couldn't reach the backend at ${HOST}.`);
    console.error(`    start it first:  npm start   (then run onboard again)\n`);
  } else {
    console.error(`\n  ${e.message}\n`);
  }
  process.exit(1);
}
