// The homepage's UI state and the one reducer that changes it.

/** @typedef {'llm' | 'slash' | 'click' | 'fallback' | 'deeplink'} Source */
/** @typedef {{kind: 'none'} | {kind: 'document', id: 'resume'}} Overlay */
/**
 * Something the visitor did without the LLM, held until the next chat request.
 * @typedef {{source: Source, action: string, args: Record<string, string>, label: string}} QuietEvent
 */
/**
 * @typedef {object} UiState
 * @property {Overlay} overlay
 * @property {'text' | 'voice'} mode
 * @property {QuietEvent[]} pendingEvents  Oldest first, at most `MAX_PENDING_EVENTS`
 */
/**
 * @typedef {{type: 'overlay/open', overlay: Overlay}
 *   | {type: 'overlay/close'}
 *   | {type: 'mode/set', mode: UiState['mode']}
 *   | {type: 'events/push', event: QuietEvent}} UiAction
 */

/** The server accepts this many events per request, so older ones are dropped. */
export const MAX_PENDING_EVENTS = 10;

/** @type {UiState} */
export const initialState = Object.freeze({
  overlay: Object.freeze({ kind: 'none' }),
  mode: 'text',
  pendingEvents: [],
});

/** @param {Overlay} a @param {Overlay} b */
function sameOverlay(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * @param {UiState} state
 * @param {UiAction} action
 * @returns {UiState}
 */
export function reducer(state, action) {
  switch (action.type) {
    case 'overlay/open':
      return sameOverlay(state.overlay, action.overlay) ? state : { ...state, overlay: action.overlay };
    case 'overlay/close':
      return state.overlay.kind === 'none' ? state : { ...state, overlay: { kind: 'none' } };
    case 'mode/set':
      return state.mode === action.mode ? state : { ...state, mode: action.mode };
    case 'events/push':
      return { ...state, pendingEvents: [...state.pendingEvents, action.event].slice(-MAX_PENDING_EVENTS) };
    default:
      return state;
  }
}

/** @typedef {(state: UiState, previous: UiState) => void} Listener */
/** @typedef {{getState: () => UiState, dispatch: (action: UiAction) => void, subscribe: (listener: Listener) => () => void}} Store */

/**
 * Listeners run synchronously after each dispatch that changes the state.
 * @param {(state: UiState, action: UiAction) => UiState} reduce
 * @param {UiState} [initial]
 * @returns {Store}
 */
export function createStore(reduce, initial = initialState) {
  let state = initial;
  /** @type {Set<Listener>} */
  const listeners = new Set();
  return {
    getState: () => state,
    dispatch(action) {
      const previous = state;
      state = reduce(state, action);
      if (state !== previous) for (const listener of listeners) listener(state, previous);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
