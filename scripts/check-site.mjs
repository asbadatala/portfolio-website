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
 * A reference is a path only when it is a site path (`/…`) or a relative module
 * specifier (`./…`). Quoted prose such as `from "All commands"` is not one.
 * @param {string} ref
 */
function isPathRef(ref) {
  return ref.startsWith('/') || ref.startsWith('./');
}

/** @param {string} ref */
function isLocal(ref) {
  return isPathRef(ref) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref) && !ref.includes('${');
}

/** @param {string} ref @param {string} fromFile @returns {string} */
function resolveRef(ref, fromFile) {
  const path = decodeURI(ref.split(/[?#]/)[0]);
  return path.startsWith('/') ? join(PUBLIC, path) : join(dirname(fromFile), path);
}

/** @param {string} target */
function exists(target) {
  if (!existsSync(target)) return false;
  return !statSync(target).isDirectory() || existsSync(join(target, 'index.html'));
}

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

  const patterns = PATTERNS[/** @type {keyof typeof PATTERNS} */ (ext)];
  if (!patterns) continue;
  const text = readFileSync(file, 'utf8');

  for (const pattern of patterns) {
    for (const [, ref] of text.matchAll(pattern)) {
      if (!isLocal(ref) || ref === '') continue;
      refCount += 1;
      const target = resolveRef(ref, file);
      const sitePath = '/' + relative(PUBLIC, target).split('\\').join('/');
      if (!exists(target)) {
        errors.push(`${where}: "${ref}" does not resolve (${sitePath})`);
      }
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
