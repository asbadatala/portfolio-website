import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildStatic, escapeHtml, splitSkills } from '../../scripts/build-static.mjs';

const PUBLIC = new URL('../../public/', import.meta.url);
const read = (/** @type {string} */ path) => readFileSync(new URL(path, PUBLIC), 'utf8');
const portfolio = JSON.parse(read('content/portfolio.json'));
const site = portfolio.profile.links.site;

test('the committed static pages match portfolio.json (npm run build:static)', () => {
  for (const [path, body] of buildStatic()) {
    assert.ok(readFileSync(new URL(path, PUBLIC)).equals(Buffer.from(body)), `public/${path} is stale`);
  }
});

test('the homepage, /resume and llms.txt carry the résumé and projects without JavaScript', () => {
  const { resume } = portfolio.documents;
  for (const path of ['index.html', 'resume/index.html', 'llms.txt']) {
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
  for (const path of ['index.html', 'resume/index.html']) {
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read(path))?.[1];
    const person = JSON.parse(json ?? '').mainEntity;
    assert.equal(person.name, portfolio.profile.name);
    assert.equal(person.jobTitle, portfolio.documents.resume.experience[0].role);
  }
});

test('a desk post page names its article as canonical, and the sitemap lists the article', () => {
  const sitemap = read('sitemap.xml');
  for (const project of portfolio.projects) {
    const blog = project.links.blog;
    if (!blog?.startsWith('/')) continue;
    assert.ok(read(`desk/${project.id}.html`).includes(`<link rel="canonical" href="${site}${blog}" />`), project.id);
    assert.ok(sitemap.includes(`<loc>${site}${blog}</loc>`), blog);
  }
  for (const path of ['/resume', '/resume.pdf']) assert.ok(sitemap.includes(`<loc>${site}${path}</loc>`), path);
});

test('commas inside parentheses do not split a skill', () => {
  assert.deepEqual(splitSkills('LLMs, RAG (search, embeddings), MCP'), ['LLMs', 'RAG (search, embeddings)', 'MCP']);
});
