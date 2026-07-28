import * as cheerio from 'cheerio';
import { fetchHtml, extractText, fetchSiteText } from './extract.js';

// pages worth reading for customer questions, most useful first
const PRIORITY = [
  /faq|questions/i,
  /hour|location|visit/i,
  /contact/i,
  /pricing|price|plans|rates|cost/i,
  /service|what-we-do|offerings/i,
  /menu/i,
  /shipping|returns|refund|policy|policies/i,
  /about/i,
  /book|appointment|schedule|reservation/i,
  /product/i,
];

/**
 * read a business's site, the homepage plus a few of its most useful internal pages
 * (faq, hours, contact, pricing...) all combined into one block of text
 * @param {string} baseUrl - the site to start from
 * @param {object} [opts]
 * @param {number} [opts.maxPages] - most pages to read total
 * @param {number} [opts.maxCharsPerPage] - cap per page
 * @param {number} [opts.maxTotal] - cap on the combined text
 * @returns {Promise<{pages: string[], content: string}>} the urls read and the joined text
 */
export async function crawlSite(baseUrl, { maxPages = 6, maxCharsPerPage = 7000, maxTotal = 28000 } = {}) {
  const base = new URL(baseUrl);
  const homeHtml = await fetchHtml(baseUrl);
  const $ = cheerio.load(homeHtml);

  // score every same-domain link by how likely it is to hold answers
  const scores = new Map(); // absolute url -> score
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    let linkUrl;
    try { linkUrl = new URL(href, base); } catch { return; }
    if (linkUrl.hostname !== base.hostname) return;
    if (!/^https?:$/.test(linkUrl.protocol)) return;
    linkUrl.hash = '';
    const urlKey = linkUrl.toString();
    if (urlKey === baseUrl || urlKey === base.toString()) return;
    const haystack = `${$(el).text()} ${linkUrl.pathname}`.toLowerCase();
    let score = 0;
    PRIORITY.forEach((pattern, i) => { if (pattern.test(haystack)) score += PRIORITY.length - i; });
    if (score > (scores.get(urlKey) ?? -1)) scores.set(urlKey, score);
  });

  const ranked = [...scores.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([url]) => url);

  const pages = [{ url: baseUrl, text: extractText(homeHtml, { maxChars: maxCharsPerPage }) }];
  let total = pages[0].text.length;

  for (const pageUrl of ranked) {
    if (pages.length >= maxPages || total >= maxTotal) break;
    try {
      const text = await fetchSiteText(pageUrl, { maxCharsPerPage, maxChars: maxCharsPerPage });
      if (text && text.length > 120) {
        pages.push({ url: pageUrl, text });
        total += text.length;
      }
    } catch {
      // skip pages that fail (404, non-html, timeout), the homepage still answers a lot on its own
    }
  }

  const content = pages
    .map((page) => `=== PAGE: ${page.url} ===\n${page.text}`)
    .join('\n\n')
    .slice(0, maxTotal);

  return { pages: pages.map((page) => page.url), content };
}
