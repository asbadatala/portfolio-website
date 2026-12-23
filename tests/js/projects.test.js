import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { projectDemoVideo, projectPills } from '../../public/js/overlays/projects.js';
import { linkTargets } from '../../public/js/actions.js';

const content = JSON.parse(readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'));
const [site, livingDc, osu, howClose] = content.projects;

const LIVING_DC_EMBED =
  'https://www.linkedin.com/embed/feed/update/urn:li:ugcPost:7537636921590788100';

test('a card shows only the pills its project has, in frame 05’s order', () => {
  assert.deepEqual(
    projectPills(site).map((pill) => pill.label),
    ['Visit ↗', 'Blog', 'Code ↗'],
  );
  assert.equal(projectPills(site).some((p) => p.kind === 'post'), false);
  assert.deepEqual(projectPills(howClose), [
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
  assert.equal(projectPills(howClose).some((p) => p.kind === 'post'), false);
  assert.deepEqual(projectPills(livingDc), [
    {
      kind: 'visit',
      label: 'Visit ↗',
      href: 'https://dc.badatala.com',
      target: 'living-dc.visit',
      external: true,
      reader: null,
    },
    {
      kind: 'demo',
      label: 'Demo',
      href: '/videos/living-dc-demo.mp4',
      external: false,
      reader: 'video',
    },
    {
      kind: 'post',
      label: 'LinkedIn',
      href: LIVING_DC_EMBED,
      external: false,
      reader: 'embed',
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
  assert.equal(projectDemoVideo(livingDc), '/videos/living-dc-demo.mp4');
  assert.equal(livingDc.linkedinPost, LIVING_DC_EMBED);
  assert.deepEqual(projectPills(osu), [
    {
      kind: 'visit',
      label: 'Visit ↗',
      href: 'https://osu.badatala.com',
      target: 'osu-campus-simulator.visit',
      external: true,
      reader: null,
    },
    {
      kind: 'demo',
      label: 'Demo',
      href: '/videos/osu-campus-simulator-demo.mp4',
      external: false,
      reader: 'video',
    },
  ]);
  assert.equal(projectDemoVideo(osu), '/videos/osu-campus-simulator-demo.mp4');
  assert.deepEqual(projectPills({ id: 'x', links: { code: '/c', demo: '/d', visit: '/v', blog: '/b' } }).map((p) => p.kind), [
    'visit',
    'demo',
    'blog',
    'code',
  ]);
});

test('a same-origin video demo is a pill that opens the lightbox; an https demo stays a new tab', () => {
  const project = {
    id: 'clips',
    links: {},
    demo: { src: '/demos/tour.webm', poster: '/demos/tour.jpg' },
  };
  assert.equal(projectDemoVideo(project), '/demos/tour.webm');
  const video = projectPills(project);
  assert.equal(video[0].reader, 'video');
  assert.equal(video[0].label, 'Demo');
  const remote = projectPills({ id: 'clips', links: { demo: 'https://example.com/demo' } });
  assert.equal(remote[0].label, 'Demo ↗');
  assert.equal(remote[0].target, 'clips.demo');
});

test('linkedinPost adds a Post pill that opens the embed lightbox, not a new tab', () => {
  const pills = projectPills({
    id: 'x',
    links: { visit: 'https://example.com' },
    linkedinPost: LIVING_DC_EMBED,
  });
  assert.deepEqual(pills.map((p) => p.kind), ['visit', 'post']);
  assert.equal(pills[1].reader, 'embed');
  assert.equal(pills[1].label, 'LinkedIn');
  assert.equal(pills[1].target, undefined);
});

test('every external pill is a target the registry accepts', () => {
  const targets = linkTargets(content);
  for (const project of content.projects) {
    for (const pill of projectPills(project)) {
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