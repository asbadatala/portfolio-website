// The site has no build step, so this is the build check: every local path the
// static site references must exist, and every JSON file under public/ must parse.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { contentSitePaths, validatePortfolio } from './content-rules.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');

const PATTERNS = {
  html: [/\s(?:src|href)\s*=\s*["']([^"']+)["']/g, /\bimport\(\s*["']([^"']+)["']\s*\)/g],
  css: [/url\(\s*["']?([^"')]+)["']?\s*\)/g],
  js: [
    /^\s*(?:import|export)\b[^'"]*?\bfrom\s*["']([^"']+)["']/gm,
    /^\s*import\s*["']([^"']+)["']/gm,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ],
};

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

/**
 * JS import specifiers include quoted prose (`from "All commands"`), so a JS
 * reference is a path only when it is a site path (`/…`) or a relative module
 * specifier (`./…`). HTML and CSS references are paths as written, including
 * `img/a.png` and `../x.html`.
 * @param {string} ref
 * @param {string} ext
 */
export function isPathRef(ref, ext) {
  if (ext === 'js') return ref.startsWith('/') || ref.startsWith('./');
  return ref.length > 0;
}

/** @param {string} ref @param {string} ext */
export function isLocal(ref, ext) {
  return isPathRef(ref, ext) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref) && !ref.includes('${');
}

/**
 * Local paths referenced in one file's text.
 * @param {string} text
 * @param {string} ext
 * @returns {string[]}
 */
export function localRefs(text, ext) {
  const patterns = PATTERNS[/** @type {keyof typeof PATTERNS} */ (ext)];
  if (!patterns) return [];
  /** @type {string[]} */
  const refs = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const ref = match[1];
      if (ref && isLocal(ref, ext)) refs.push(ref);
    }
  }
  return refs;
}

/** @param {string} ref @param {string} fromFile @returns {string} */
function resolveRef(ref, fromFile) {
  const path = decodeURI(ref.split(/[?#]/)[0]);
  return path.startsWith('/') ? join(PUBLIC, path) : join(dirname(fromFile), path);
}

/**
 * A site-path blog must be a real article. The reader and the prompt both require an h1.
 * @param {string} html
 * @param {string} href
 * @returns {string[]}
 */
export function articleProblems(html, href) {
  /** @type {string[]} */
  const problems = [];
  if (!/<article[\s>]/i.test(html)) problems.push(`${href}: no <article>`);
  if (!/<h1[\s>]/i.test(html)) problems.push(`${href}: no <h1>`);
  return problems;
}

/** Desk blog URLs rewrite to index.html on Vercel and in server.py. */
const READER_BLOG = /^\/projects\/[a-z0-9]+(?:-[a-z0-9]+)*\/blog\/?$/;

/** @param {string} sitePath */
function readerBlogResolves(sitePath) {
  return READER_BLOG.test(sitePath) && existsSync(join(PUBLIC, 'index.html'));
}

/** @param {string} target */
function exists(target) {
  if (!existsSync(target)) return false;
  return !statSync(target).isDirectory() || existsSync(join(target, 'index.html'));
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
const errors = [];
const files = walk(PUBLIC);
let refCount = 0;

for (const file of files) {
  const ext = file.split('.').pop() ?? '';
  const where = relative(ROOT, file);

  if (ext === 'json') {
    try {
      JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      errors.push(`${where}: invalid JSON (${/** @type {Error} */ (error).message})`);
    }
    continue;
  }

  if (!(ext in PATTERNS)) continue;
  const text = readFileSync(file, 'utf8');

  for (const ref of localRefs(text, ext)) {
    refCount += 1;
    const target = resolveRef(ref, file);
    const sitePath = '/' + relative(PUBLIC, target).split('\\').join('/');
    if (readerBlogResolves(ref.split(/[?#]/)[0])) continue;
    if (!exists(target)) {
      errors.push(`${where}: "${ref}" does not resolve (${sitePath})`);
    }
  }
}

const CONTENT = join(PUBLIC, 'content', 'portfolio.json');
try {
  const content = JSON.parse(readFileSync(CONTENT, 'utf8'));
  const problems = validatePortfolio(content);
  errors.push(...problems.map((problem) => `public/content/portfolio.json: ${problem}`));
  if (problems.length === 0) {
    for (const path of contentSitePaths(content)) {
      refCount += 1;
      if (!exists(resolveRef(path, CONTENT))) {
        errors.push(`public/content/portfolio.json: "${path}" does not resolve`);
      }
    }
    for (const project of content.projects ?? []) {
      const href = project.links?.blog;
      if (typeof href !== 'string' || !/^\/(?![/\\])/.test(href)) continue;
      const file = resolveRef(href, CONTENT);
      refCount += 1;
      if (!exists(file)) {
        errors.push(`public/content/portfolio.json: "${href}" does not resolve`);
        continue;
      }
      errors.push(...articleProblems(readFileSync(file, 'utf8'), href));
    }
  }
} catch (error) {
  errors.push(`public/content/portfolio.json: ${/** @type {Error} */ (error).message}`);
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  console.error(`\ncheck-site: ${errors.length} problem(s)`);
  process.exit(1);
}
console.log(`check-site: ${refCount} local references across ${files.length} files resolve`);
}
