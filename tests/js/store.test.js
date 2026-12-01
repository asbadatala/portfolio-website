import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createStore, initialState, MAX_PENDING_EVENTS, reducer } from '../../public/js/store.js';

/** @type {import('../../public/js/store.js').Overlay} */
const resume = { kind: 'document', id: 'resume' };

test('opening and closing an overlay', () => {
  const open = reducer(initialState, { type: 'overlay/open', overlay: resume });
  assert.deepEqual(open.overlay, resume);
  assert.deepEqual(reducer(open, { type: 'overlay/close' }).overlay, { kind: 'none' });
});

test('actions that change nothing return the same state', () => {
  const open = reducer(initialState, { type: 'overlay/open', overlay: resume });
  assert.equal(reducer(open, { type: 'overlay/open', overlay: { kind: 'document', id: 'resume' } }), open);
  assert.equal(reducer(initialState, { type: 'overlay/close' }), initialState);
  assert.equal(reducer(initialState, { type: 'mode/set', mode: 'text' }), initialState);
});

test('focusing a project opens the grid and outlines that card', () => {
  const focused = reducer(initialState, { type: 'project/focus', id: 'how-close' });
  assert.deepEqual(focused.overlay, { kind: 'projects', layout: 'grid' });
  assert.equal(focused.focusedProject, 'how-close');
  assert.equal(reducer(focused, { type: 'project/focus', id: 'how-close' }), focused);

  const moved = reducer(focused, { type: 'project/focus', id: 'portfolio' });
  assert.equal(moved.overlay, focused.overlay, 'the open grid is kept as it is');
  assert.equal(moved.focusedProject, 'portfolio');
});

test('the outline goes when the grid closes or another overlay replaces it', () => {
  const focused = reducer(initialState, { type: 'project/focus', id: 'portfolio' });
  assert.equal(reducer(focused, { type: 'overlay/close' }).focusedProject, null);
  assert.equal(reducer(focused, { type: 'overlay/open', overlay: resume }).focusedProject, null);
  assert.equal(reducer(focused, { type: 'overlay/open', overlay: { kind: 'projects', layout: 'grid' } }), focused);
});

test('mode switches between text and voice', () => {
  assert.equal(reducer(initialState, { type: 'mode/set', mode: 'voice' }).mode, 'voice');
});

test('quiet events keep only the newest ten', () => {
  let state = initialState;
  for (let i = 0; i < MAX_PENDING_EVENTS + 3; i += 1) {
    state = reducer(state, {
      type: 'events/push',
      event: { source: 'click', action: 'focus_project', args: { id: `p${i}` } },
    });
  }
  assert.equal(state.pendingEvents.length, MAX_PENDING_EVENTS);
  assert.equal(state.pendingEvents[0].args.id, 'p3');
  assert.equal(state.pendingEvents.at(-1)?.args.id, 'p12');
  assert.deepEqual(initialState.pendingEvents, [], 'the initial state is not mutated');
});

test('sent events leave the queue; ones queued meanwhile stay', () => {
  let state = initialState;
  for (const id of ['a', 'b', 'c']) {
    state = reducer(state, { type: 'events/push', event: { source: 'click', action: 'focus_project', args: { id } } });
  }
  state = reducer(state, { type: 'events/sent', count: 2 });
  assert.deepEqual(state.pendingEvents.map((event) => event.args.id), ['c']);
  assert.equal(reducer(state, { type: 'events/sent', count: 0 }), state, 'nothing sent, nothing changes');
});

test('the store notifies listeners only when the state changes', () => {
  const store = createStore(reducer);
  /** @type {[string, string][]} */
  const seen = [];
  const unsubscribe = store.subscribe((state, previous) => seen.push([previous.overlay.kind, state.overlay.kind]));

  store.dispatch({ type: 'overlay/close' });
  store.dispatch({ type: 'overlay/open', overlay: resume });
  store.dispatch({ type: 'overlay/open', overlay: resume });
  unsubscribe();
  store.dispatch({ type: 'overlay/close' });

  assert.deepEqual(seen, [['none', 'document']]);
  assert.equal(store.getState().overlay.kind, 'none');
});
