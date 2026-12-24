import { test } from 'node:test';
import assert from 'node:assert/strict';

import { articleProblems, isLocal, isPathRef, localRefs } from '../../scripts/check-site.mjs';

test('HTML and CSS relative paths are files; JS prose is not', () => {
  for (const ext of ['html', 'css']) {
    assert.equal(isPathRef('img/a.png', ext), true, ext);
    assert.equal(isPathRef('../x.html', ext), true, ext);
    assert.equal(isLocal('img/a.png', ext), true, ext);
    assert.equal(isLocal('../x.html', ext), true, ext);
    assert.equal(isLocal('./a.css', ext), true, ext);
    assert.equal(isLocal('/css/home.css', ext), true, ext);
    assert.equal(isLocal('https://example.com/a.png', ext), false, ext);
    assert.equal(isLocal('//cdn.example/a.png', ext), false, ext);
    assert.equal(isLocal('#top', ext), false, ext);
  }

  assert.equal(isPathRef('img/a.png', 'js'), false);
  assert.equal(isPathRef('../x.js', 'js'), false);
  assert.equal(isPathRef('All commands', 'js'), false);
  assert.equal(isPathRef('./store.js', 'js'), true);
  assert.equal(isPathRef('/js/main.js', 'js'), true);
});

test('the scanners keep HTML and CSS relatives and drop JS prose', () => {
  const html = '<img src="img/a.png"><a href="../x.html"><a href="/blog/a.html"><a href="https://example.com">';
  assert.deepEqual(localRefs(html, 'html'), ['img/a.png', '../x.html', '/blog/a.html']);

  const css = 'a{background:url(img/a.png)} b{background:url("../x.html")} c{background:url(/a.png)} d{background:url(https://example.com/a.png)}';
  assert.deepEqual(localRefs(css, 'css'), ['img/a.png', '../x.html', '/a.png']);

  const js = [
    'import { x } from "./store.js";',
    'import { y } from "/js/sse.js";',
    'import { z } from "../skipped.js";',
    'import x from "All commands";',
    '/** Opened from "All commands" rather than the input. */',
  ].join('\n');
  assert.deepEqual(localRefs(js, 'js'), ['./store.js', '/js/sse.js']);
});

test('a site-path blog is an article with an h1', () => {
  assert.deepEqual(articleProblems('<article><h1>Hi</h1></article>', '/blog/a.html'), []);
  assert.deepEqual(articleProblems('<div><p>Hi</p></div>', '/blog/a.html'), [
    '/blog/a.html: no <article>',
    '/blog/a.html: no <h1>',
  ]);
});
