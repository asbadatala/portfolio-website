import { test } from 'node:test';
import assert from 'node:assert/strict';

import { seedPlan, stepsTo } from '../../public/js/desk-history.js';

test('a cold post is the desk, then the grid, then the post', () => {
  const plan = seedPlan('https://badatala.com/projects/how-close/blog');
  assert.deepEqual(plan.landed, { desk: 'post', id: 'how-close' });
  assert.deepEqual(plan.replace, { state: { desk: 'none', nav: 0 }, url: '/' });
  assert.deepEqual(plan.pushes.map((step) => step.url), ['/?view=projects', '/projects/how-close/blog']);
  assert.deepEqual(plan.pushes.map((step) => step.state.nav), [1, 2]);
});

test('a cold grid keeps the outlined card and does not push the desk twice', () => {
  const plan = seedPlan('http://localhost:4173/?view=projects&project=portfolio');
  assert.deepEqual(plan.landed, { desk: 'grid', project: 'portfolio' });
  assert.equal(plan.pushes.length, 1);
  assert.equal(plan.pushes[0].url, '/?view=projects&project=portfolio');
  assert.deepEqual(plan.pushes[0].state, { desk: 'grid', nav: 1, project: 'portfolio' });
});

test('the bare desk and the résumé are one entry, not a stack', () => {
  assert.deepEqual(seedPlan('http://localhost/').pushes, []);
  assert.equal(seedPlan('http://localhost/').replace.url, '/');
  const resume = seedPlan('http://localhost/?view=resume');
  assert.deepEqual(resume.landed, { desk: 'none' });
  assert.equal(resume.replace.url, '/?view=resume');
  assert.deepEqual(resume.replace.state, { desk: 'none', nav: 0, page: 'resume' });
  assert.deepEqual(resume.pushes, []);
});

test('stepsTo counts the sheet entry sitting on top', () => {
  assert.equal(stepsTo({ nav: 2 }, 1), 1);
  assert.equal(stepsTo({ nav: 2, sheet: true }, 1), 2);
  assert.equal(stepsTo({ nav: 2, sheet: true }, 0), 3);
  assert.equal(stepsTo(null, 0), 0);
  assert.equal(stepsTo({ nav: 0 }, 1), 0);
});
