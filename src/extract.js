import * as cheerio from 'cheerio';

/**
 * fetch a page's raw html
 * uses a timeout and a real user-agent so sites don't reject us
 * @param {string} url - page to fetch
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs] - give up after this many ms
 * @returns {Promise<string>} the page html
 */
export async function fetchHtml(url, { timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; SupportAI/0.1; +https://example.com/bot)' },
      redirect: 'follow',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(`Failed to fetch ${url}: HTTP ${response.status} ${response.statusText}`);
  const contentType = response.headers.get('content-type') || '';
  if (!/html|text/i.test(contentType)) throw new Error(`${url} is not an HTML page (${contentType || 'unknown type'})`);
  return await response.text();
}

/**
 * turn page html into the readable text the ai answers from
 * keeps nav and footer on purpose since that is usually where hours and contact info live
 * @param {string} html - raw page html
 * @param {object} [opts]
 * @param {number} [opts.maxChars] - hard cap on how much text to return
 * @returns {string} the cleaned page text
 */
export function extractText(html, { maxChars = 16000 } = {}) {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, iframe, template').remove();
  const title = $('title').first().text().trim();
  const description = $('meta[name="description"]').attr('content')?.trim() || '';
  const body = $('body').text().replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
  const parts = [];
  if (title) parts.push(`Page title: ${title}`);
  if (description) parts.push(`Description: ${description}`);
  parts.push(body);
  return parts.join('\n\n').slice(0, maxChars);
}

/**
 * convenience wrapper, fetch one page then pull its text out in a single call
 * @param {string} url - page to read
 * @param {object} [opts] - passed straight through to fetchHtml and extractText
 * @returns {Promise<string>} the page text
 */
export async function fetchSiteText(url, opts = {}) {
  return extractText(await fetchHtml(url, opts), opts);
}
