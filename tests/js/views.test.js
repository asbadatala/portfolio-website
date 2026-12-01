import { test } from 'node:test';
import assert from 'node:assert/strict';

import { deepLinkCalls, viewParams } from '../../public/js/views.js';

const calls = (/** @type {string} */ search) => deepLinkCalls(new URLSearchParams(search));

test('deep links name the actions to run, best first', () => {
  assert.deepEqual(calls('?view=resume'), [['open_document', { id: 'resume' }]]);
  assert.deepEqual(calls('?view=projects'), [['show_projects', { layout: 'grid' }]]);
  assert.deepEqual(calls('?view=projects&project=how-close'), [
    ['focus_project', { id: 'how-close' }],
    ['show_projects', { layout: 'grid' }],
  ]);
  assert.deepEqual(calls('?project=how-close'), [], 'a project alone opens nothing');
  assert.deepEqual(calls('?view=carousel'), []);
  assert.deepEqual(calls(''), []);
});

test('the address follows the open overlay and the outlined card', () => {
  assert.deepEqual(viewParams({ overlay: { kind: 'none' }, focusedProject: null }), { view: null, project: null });
  assert.deepEqual(viewParams({ overlay: { kind: 'document', id: 'resume' }, focusedProject: null }), {
    view: 'resume',
    project: null,
  });
  assert.deepEqual(viewParams({ overlay: { kind: 'projects', layout: 'grid' }, focusedProject: null }), {
    view: 'projects',
    project: null,
  });
  assert.deepEqual(viewParams({ overlay: { kind: 'projects', layout: 'grid' }, focusedProject: 'portfolio' }), {
    view: 'projects',
    project: 'portfolio',
  });
});
