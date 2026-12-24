import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { contentSitePaths, validatePortfolio } from '../../scripts/content-rules.mjs';

const portfolio = JSON.parse(
  readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'),
);
const copy = () => structuredClone(portfolio);

test('the shipped content file is valid', () => {
  assert.deepEqual(validatePortfolio(portfolio), []);
});

test('the projects knowledge-base doc covers each public shipped project', () => {
  const kb = readFileSync(
    new URL('../../data_ingestion/documents/30_projects_and_extras.md', import.meta.url),
    'utf8',
  );
  for (const phrase of [
    'howclose.vercel.app',
    'dc.badatala.com',
    'osu.badatala.com',
    'jetpack',
    'seatmap-3d-viewer.vercel.app',
    'badatala.com',
    '3,415',
  ]) {
    assert.ok(kb.includes(phrase), phrase);
  }
  assert.doesNotMatch(kb, /\bUri\b/);
  assert.doesNotMatch(kb, /couples/i);
});

test('projects follow frame 05 and Ankit’s answers', () => {
  assert.deepEqual(
    portfolio.projects.map((/** @type {any} */ p) => p.id),
    ['portfolio', 'living-dc', 'osu-campus-simulator', 'how-close'],
  );
  const [site, livingDc, osu, howClose] = portfolio.projects;
  assert.equal(site.links.demo, undefined, 'Demo stays hidden until the video exists');
  assert.match(howClose.description, /3,415 data center sites/);
  assert.equal(howClose.links.visit, 'https://howclose.vercel.app');
  assert.equal(livingDc.links.visit, 'https://dc.badatala.com');
  assert.equal(osu.links.visit, 'https://osu.badatala.com');
  assert.equal(osu.demo.src, '/videos/osu-campus-simulator-demo.mp4');
  assert.equal(livingDc.links.blog, '/blog/living-dc-many-public-data-feeds-one-3d-map.html');
  assert.equal(livingDc.links.code, 'https://github.com/asbadatala/living-dc');
  assert.equal(livingDc.demo.src, '/videos/living-dc-demo.mp4');
  assert.equal(livingDc.demo.poster, '/videos/living-dc-demo-poster.jpg');
  assert.deepEqual(livingDc.featuredIn.map((/** @type {any} */ item) => item.label), ['Smart City Top 100', 'YC Astra Games']);
  assert.equal(
    livingDc.image.alt,
    'Living DC 3D view of the Jefferson Memorial on the Tidal Basin',
  );
  assert.equal(livingDc.status, 'Live');
  assert.match(livingDc.description, /70\+ live data sources/);
  assert.match(livingDc.description, /Metro trains, buses, weather and radar/);
  assert.doesNotMatch(livingDc.status, /Living Boston/i);
  assert.doesNotMatch(livingDc.description, /miniature/i);
});

test('the résumé keeps the PDF’s figures', () => {
  const text = JSON.stringify(portfolio.documents.resume);
  assert.match(text, /saving \$5M annually/);
  assert.match(text, /\$72,000 a year/);
  assert.match(text, /U\.S\. Patent Application No\. 19\/561,107/);
  assert.doesNotMatch(text, /How Close|192K/);
});

test('reports a duplicate project id', () => {
  const data = copy();
  data.projects[1].id = 'portfolio';
  assert.deepEqual(validatePortfolio(data), ['projects[1].id "portfolio" is a duplicate']);
});

test('reports unknown link kinds and non-https URLs', () => {
  const data = copy();
  data.projects[0].links.video = 'https://example.com';
  data.profile.links.github = 'http://github.com/asbadatala';
  assert.deepEqual(validatePortfolio(data), [
    'profile.links.github must be an https:// URL or a site path',
    'projects[0].links.video is not one of visit, demo, blog, code',
  ]);
});

test('reports unfilled template text', () => {
  const data = copy();
  data.projects[2].description = '[ONE-LINE DESCRIPTION]';
  assert.deepEqual(validatePortfolio(data), ['projects[2].description is unfilled template text']);
});

test('reports a project with neither an image nor a placeholder', () => {
  const data = copy();
  data.projects[2].image = {};
  delete data.projects[2].title;
  assert.deepEqual(validatePortfolio(data), [
    'projects[2].title must be a non-empty string',
    'projects[2].image needs either src and alt, or a placeholder',
  ]);
});

test('rejects protocol-relative paths that point at another host', () => {
  for (const path of ['//evil.example/x.pdf', '/\\evil.example/x.pdf']) {
    const data = copy();
    data.documents.resume.pdf = path;
    data.projects[0].image.src = path;
    data.projects[0].links.blog = path;
    data.profile.links.site = path;
    assert.deepEqual(validatePortfolio(data), [
      'profile.links.site must be an https:// URL or a site path',
      'documents.resume.pdf must be a site path',
      'projects[0].image.src must be a site path',
      'projects[0].links.blog must be an https:// URL or a site path',
    ]);
  }
});

test('lists the site paths the content points at', () => {
  assert.deepEqual(contentSitePaths(portfolio), [
    '/objects/Ankit_Badatala_Resume_Dec_18.pdf',
    '/objects/projects/portfolio-card.webp',
    '/content/blog/streaming-voice-ai-pipeline.html',
    '/objects/projects/living-dc-card.webp',
    '/blog/living-dc-many-public-data-feeds-one-3d-map.html',
    '/videos/living-dc-demo.mp4',
    '/videos/living-dc-demo-poster.jpg',
    '/objects/projects/osu-campus-simulator-card.webp',
    '/videos/osu-campus-simulator-demo.mp4',
    '/videos/osu-campus-simulator-demo-poster.jpg',
    '/objects/projects/how-close-card.webp',
    '/blog/how-close-data-center-proximity.html',
  ]);
});
