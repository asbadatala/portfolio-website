import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (/** @type {string} */ path) => readFileSync(new URL(`../../public/${path}`, import.meta.url), 'utf8');

test('the content fetch matches its preload, so the browser reuses it', () => {
  const preload = read('index.html').match(/<link rel="preload" href="\/content\/portfolio\.json"[^>]*>/)?.[0];
  assert.ok(preload, 'index.html preloads the content file');
  assert.match(preload, /\bas="fetch"/);
  assert.match(preload, /\scrossorigin(?:="anonymous")?\s/, 'crossorigin="anonymous" is credentials "same-origin"');
  assert.match(
    read('js/main.js'),
    /fetch\('\/content\/portfolio\.json', \{ credentials: 'same-origin' \}\)/,
  );
});
