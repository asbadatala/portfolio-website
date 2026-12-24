import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildStatic, escapeHtml, isoMonth, splitSkills } from '../../scripts/build-static.mjs';

const PUBLIC = new URL('../../public/', import.meta.url);
const read = (/** @type {string} */ path) => readFileSync(new URL(path, PUBLIC), 'utf8');
const portfolio = JSON.parse(read('content/portfolio.json'));
const site = portfolio.profile.links.site;

test('the committed static pages match portfolio.json (npm run build:static)', () => {
  for (const [path, body] of buildStatic()) {
    assert.ok(readFileSync(new URL(path, PUBLIC)).equals(Buffer.from(body)), `public/${path} is stale`);
  }
});

test('the homepage and llms.txt carry the résumé and projects without JavaScript', () => {
  const { resume } = portfolio.documents;
  for (const path of ['index.html', 'llms.txt']) {
    const text = read(path);
    const has = (/** @type {string} */ s) =>
      assert.ok(text.includes(path.endsWith('.html') ? escapeHtml(s) : s), `${path}: ${s}`);
    for (const job of resume.experience) {
      has(job.org);
      for (const item of job.highlights) [item.text, ...item.details].forEach(has);
    }
    for (const skill of resume.skills) has(skill.items);
    for (const project of portfolio.projects) has(project.description);
    assert.ok(text.includes('/resume.pdf'), path);
    assert.ok(!text.includes(portfolio.profile.phone), `${path} leaves the phone number to the PDF`);
  }
});

test('the structured data parses and names the current job', () => {
  const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read('index.html'))?.[1];
  const person = JSON.parse(json ?? '').mainEntity;
  assert.equal(person.name, portfolio.profile.name);
  assert.equal(person.jobTitle, portfolio.documents.resume.experience[0].role);
});

test('a post page names itself as canonical, has its own metadata, and is in the sitemap', () => {
  const sitemap = read('sitemap.xml');
  for (const project of portfolio.projects) {
    if (!project.links.blog?.startsWith('/')) continue;
    const url = `${site}/projects/${project.id}/blog`;
    const html = read(`desk/${project.id}.html`);
    assert.ok(html.includes(`<link rel="canonical" href="${url}" />`), url);
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];
    const post = JSON.parse(json ?? '');
    assert.equal(post['@type'], 'BlogPosting');
    assert.equal(post.url, url);
    assert.ok(html.includes(`<title>${escapeHtml(post.headline)} - `), url);
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), url);
  }
  assert.ok(sitemap.includes(`<loc>${site}/resume.pdf</loc>`));
  assert.equal(isoMonth('December 2026'), '2026-12');
});

test('a desk post page carries the article, not the résumé', () => {
  const html = read('desk/how-close.html');
  assert.ok(html.includes('What I Was Building'));
  assert.ok(!html.includes('JPMorgan'));
});

test('commas inside parentheses do not split a skill', () => {
  assert.deepEqual(splitSkills('LLMs, RAG (search, embeddings), MCP'), ['LLMs', 'RAG (search, embeddings)', 'MCP']);
});
