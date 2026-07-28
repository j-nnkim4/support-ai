import Anthropic from '@anthropic-ai/sdk';

// defaults to the current model, override with MODEL=claude-haiku-4-5 (cheaper) or MODEL=claude-sonnet-4-6
// for a high-volume support bot once you trust the answer quality
const MODEL = process.env.MODEL || 'claude-opus-4-8';

// lazy client so the server still boots with no key set, reads ANTHROPIC_API_KEY from env
let anthropic;
const getClient = () => (anthropic ??= new Anthropic());

/**
 * answer a customer question using ONLY the supplied website content
 * the grounding plus the "don't make things up" rule is what makes this safe to put in front of real customers
 * @param {object} args
 * @param {string} args.business - business name, used in the assistant persona
 * @param {string} args.siteText - the crawled site text the answer has to come from
 * @param {string} args.question - the customer's question
 * @param {Array} [args.history] - earlier turns so an sms thread keeps context
 * @param {string} [args.channel] - pass "sms" to trim the reply to text-message length
 * @returns {Promise<string>} the assistant's answer
 */
export async function answerQuestion({ business, siteText, question, history = [], channel }) {
  // over sms keep replies tiny, every 160 chars (70 with emoji) is a separately billed segment
  const smsRule =
    channel === 'sms'
      ? `\nThis is a text-message (SMS) conversation: reply in 1-2 short sentences, under ~300 characters,` +
        ` plain text only - no markdown, no bullet lists, no emoji.`
      : '';

  const system = [
    `You are a friendly, concise customer-support assistant for ${business || 'this business'}.`,
    `Answer the customer's question using ONLY the information in the WEBSITE CONTENT below.`,
    `If the answer is not in the content, say you don't have that detail and suggest contacting the`,
    `business directly - never invent hours, prices, policies, or contact info.`,
    `Keep answers short, warm, and specific.${smsRule}`,
    ``,
    `=== WEBSITE CONTENT ===`,
    siteText,
    `=== END WEBSITE CONTENT ===`,
  ].join('\n');

  const response = await getClient().messages.create({
    model: MODEL,
    max_tokens: channel === 'sms' ? 300 : 1024,
    system,
    messages: [...history, { role: 'user', content: question }],
  });

  return response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}
