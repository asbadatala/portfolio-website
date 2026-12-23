import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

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

test('every post names itself as canonical, has its metadata, and is in the sitemap', () => {
  const sitemap = read('sitemap.xml');
  for (const dir of ['blog/', 'content/blog/']) {
    for (const name of readdirSync(new URL(dir, PUBLIC)).filter((file) => file.endsWith('.html'))) {
      const url = `${site}/${dir}${name}`;
      const html = read(dir + name);
      assert.ok(html.includes(`<link rel="canonical" href="${url}" />`), url);
      const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];
      assert.equal(JSON.parse(json ?? '').url, url);
      assert.ok(sitemap.includes(`<loc>${url}</loc>`), url);
    }
  }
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
