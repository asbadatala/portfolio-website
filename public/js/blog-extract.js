// Lift a standalone public/blog HTML page into the desk reader.
// The HTML file stays the canonical article; this only borrows the piece the sheet shows.

const KEEP = new Set([
  'H2', 'H3', 'H4', 'P', 'UL', 'OL', 'LI', 'PRE', 'CODE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT',
  'TR', 'TH', 'TD', 'A', 'STRONG', 'EM', 'B', 'I', 'HR', 'BR', 'BLOCKQUOTE', 'FIGURE',
]);

/**
 * @typedef {object} ExtractedPost
 * @property {string} title
 * @property {string} date
 * @property {string} byline  Empty when the post names no writers
 * @property {string} subtitle
 * @property {string} html  Sanitized `.blog-post-content`
 * @property {number} minutes  Word count at 200 wpm, at least 1
 */

/** @param {string} text */
export function readingMinutes(text) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/**
 * @param {ParentNode} node
 * @param {Document} doc
 * @returns {DocumentFragment}
 */
function sanitize(node, doc) {
  const frag = doc.createDocumentFragment();
  for (const child of node.childNodes) {
    if (child.nodeType === Node.COMMENT_NODE) continue;
    if (child.nodeType === Node.TEXT_NODE) {
      frag.append(child.cloneNode());
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = /** @type {HTMLElement} */ (child);
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'NOSCRIPT') continue;
    if (!KEEP.has(el.tagName)) {
      frag.append(sanitize(el, doc));
      continue;
    }
    const copy = doc.createElement(el.tagName.toLowerCase());
    // A heading keeps its id, so a footnote in the post can point at it.
    if (/^H[234]$/.test(el.tagName) && el.id) copy.id = el.id;
    if (el.tagName === 'A') {
      const href = el.getAttribute('href');
      if (href) {
        copy.setAttribute('href', href);
        // An https link must not navigate the desk away.
        if (href.startsWith('https://')) {
          copy.setAttribute('target', '_blank');
          copy.setAttribute('rel', 'noopener');
        }
      }
    }
    if (el.tagName === 'TH' || el.tagName === 'TD') {
      const align = el.style.textAlign;
      if (align === 'right' || align === 'center' || align === 'left') copy.style.textAlign = align;
    }
    copy.append(sanitize(el, doc));
    frag.append(copy);
  }
  return frag;
}

/**
 * Date, h1, subtitle and the article body. Null when the file has no article h1.
 * Scripts, the TOC and comments are dropped.
 * @param {string} html
 * @returns {ExtractedPost | null}
 */
export function extractPost(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const h1 = doc.querySelector('article h1');
  const title = h1?.textContent?.trim() ?? '';
  if (!title) return null;
  const date = doc.querySelector('.blog-post-date')?.textContent?.trim() ?? '';
  const byline = doc.querySelector('.blog-post-byline')?.textContent?.trim() ?? '';
  const subtitle = doc.querySelector('.blog-post-subtitle')?.textContent?.trim() ?? '';
  const content = doc.querySelector('.blog-post-content');
  const holder = doc.createElement('div');
  if (content) holder.append(sanitize(content, doc));
  const bodyText = holder.textContent ?? '';
  return {
    title,
    date,
    byline,
    subtitle,
    html: holder.innerHTML,
    minutes: readingMinutes(`${title} ${subtitle} ${bodyText}`),
  };
}

/** @type {Map<string, Promise<ExtractedPost>>} */
const cache = new Map();

/**
 * Fetch one site-path post and cache the extract. A failed fetch is not cached.
 * @param {string} href
 * @returns {Promise<ExtractedPost>}
 */
export function loadPost(href) {
  const hit = cache.get(href);
  if (hit) return hit;
  const pending = fetch(href, { credentials: 'same-origin' }).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const post = extractPost(await response.text());
    if (!post) throw new Error('no article');
    return post;
  });
  cache.set(href, pending);
  pending.catch(() => cache.delete(href));
  return pending;
}
