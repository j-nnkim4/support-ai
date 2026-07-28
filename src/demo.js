import 'dotenv/config';
import { fetchSiteText } from './extract.js';
import { answerQuestion } from './answer.js';

/**
 * the wedge demo, point it at any business's website plus a customer question and it answers from
 * that site's own content, this doubles as the portfolio proof and the cold-outreach hook
 *
 *   npm run demo -- https://somebakery.com "Are you open on Sundays?"
 *   node src/demo.js https://somebakery.com "Do you do custom cakes?"
 */
const [, , url, ...questionParts] = process.argv;
const question = questionParts.join(' ').trim();

if (!url || !question) {
  console.error('Usage: npm run demo -- <website-url> "<customer question>"');
  process.exit(1);
}

try {
  console.log(`\n-> Reading ${url} ...`);
  const siteText = await fetchSiteText(url);
  console.log(`-> Pulled ${siteText.length} chars of content. Asking the assistant...\n`);

  const business = new URL(url).hostname.replace(/^www\./, '');
  const answer = await answerQuestion({ business, siteText, question });

  console.log(`Q: ${question}`);
  console.log(`A: ${answer}\n`);
} catch (err) {
  console.error(`\n${err.message}`);
  if (/ANTHROPIC_API_KEY|api[_ ]?key|authentication/i.test(err.message)) {
    console.error('  Set your Anthropic API key: put ANTHROPIC_API_KEY=sk-ant-... in a .env file (see README).');
  }
  process.exit(1);
}
