import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { clickLabel, projectPills } from '../../public/js/overlays/projects.js';
import { linkTargets } from '../../public/js/actions.js';

const content = JSON.parse(readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'));
const [site, howClose, mobile] = content.projects;

test('a card shows only the pills its project has, in frame 05’s order', () => {
  assert.deepEqual(
    projectPills(site).map((pill) => pill.label),
    ['Visit', 'Blog', 'Code'],
    'Demo stays hidden until the video exists',
  );
  assert.deepEqual(projectPills(howClose), [
    { kind: 'visit', label: 'Visit', target: 'how-close.visit', href: 'https://howclose.vercel.app' },
  ]);
  assert.deepEqual(projectPills(mobile), []);
  assert.deepEqual(projectPills({ id: 'x', links: { code: '/c', demo: '/d', visit: '/v', blog: '/b' } }).map((p) => p.kind), [
    'visit',
    'demo',
    'blog',
    'code',
  ]);
});

test('every pill is a target the registry accepts', () => {
  const targets = linkTargets(content);
  for (const project of content.projects) {
    for (const pill of projectPills(project)) assert.ok(targets.includes(pill.target), pill.target);
  }
});

test('a pill click reads like the brief’s quiet event', () => {
  assert.equal(clickLabel('Demo', 'portfolio'), 'Demo on project "portfolio"');
});

test('the mobile-app card says coming soon and never shows the word placeholder', () => {
  assert.equal(mobile.description, 'Coming soon');
  for (const project of content.projects) {
    const shown = [project.title, project.status, project.description, ...projectPills(project).map((p) => p.label)];
    assert.doesNotMatch(shown.join(' '), /placeholder/i);
  }
});
