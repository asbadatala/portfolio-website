import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { projectPills } from '../../public/js/overlays/projects.js';
import { linkTargets } from '../../public/js/actions.js';

const content = JSON.parse(readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'));
const [site, livingDc, howClose] = content.projects;

test('a card shows only the pills its project has, in frame 05’s order', () => {
  const siteUrl = content.profile.links.site;
  assert.deepEqual(
    projectPills(site, { site: siteUrl }).map((pill) => pill.label),
    ["You're here", 'Blog', 'Code ↗'],
    'Demo stays hidden until the video exists, and Visit of this site is not a link',
  );
  assert.equal(projectPills(site, { site: siteUrl })[0].here, true);
  assert.deepEqual(projectPills(howClose, { site: siteUrl }), [
    {
      kind: 'visit',
      label: 'Visit ↗',
      href: 'https://howclose.vercel.app',
      target: 'how-close.visit',
      external: true,
      reader: null,
    },
    {
      kind: 'blog',
      label: 'Blog',
      href: '/projects/how-close/blog',
      external: false,
      reader: 'post',
    },
    {
      kind: 'code',
      label: 'Code ↗',
      href: 'https://github.com/asbadatala/data-center-proximity',
      target: 'how-close.code',
      external: true,
      reader: null,
    },
  ]);
  assert.deepEqual(projectPills(livingDc, { site: siteUrl }), [
    {
      kind: 'visit',
      label: 'Visit ↗',
      href: 'https://living-dc.fly.dev',
      target: 'living-dc.visit',
      external: true,
      reader: null,
    },
    {
      kind: 'blog',
      label: 'Blog',
      href: '/projects/living-dc/blog',
      external: false,
      reader: 'post',
    },
    {
      kind: 'code',
      label: 'Code ↗',
      href: 'https://github.com/asbadatala/living-dc',
      target: 'living-dc.code',
      external: true,
      reader: null,
    },
  ]);
  assert.deepEqual(projectPills({ id: 'x', links: { code: '/c', demo: '/d', visit: '/v', blog: '/b' } }).map((p) => p.kind), [
    'visit',
    'demo',
    'blog',
    'code',
  ]);
});

test('a same-origin video demo reuses the reader; an https demo stays a new tab', () => {
  const video = projectPills({ id: 'clips', links: { demo: '/demos/tour.webm' } });
  assert.equal(video[0].reader, 'video');
  assert.equal(video[0].label, 'Demo');
  const remote = projectPills({ id: 'clips', links: { demo: 'https://example.com/demo' } });
  assert.equal(remote[0].label, 'Demo ↗');
  assert.equal(remote[0].target, 'clips.demo');
});

test('every external pill is a target the registry accepts', () => {
  const targets = linkTargets(content);
  for (const project of content.projects) {
    for (const pill of projectPills(project, { site: content.profile.links.site })) {
      if (pill.target) assert.ok(targets.includes(pill.target), pill.target);
    }
  }
});

test('project cards never show the word placeholder', () => {
  for (const project of content.projects) {
    const shown = [project.title, project.status, project.description, ...projectPills(project).map((p) => p.label)];
    assert.doesNotMatch(shown.join(' '), /placeholder/i);
  }
});
