// Shareable addresses: `?view=` names the open overlay and `&project=` the
// outlined card, e.g. /?view=projects&project=how-close.

/** @typedef {import('./store.js').UiState} UiState */
/** @typedef {[name: string, args: Record<string, string>]} Call */

/**
 * The actions a deep link asks for, best first: the caller runs the first that
 * the registry accepts, so an unknown project still opens the grid.
 * @param {URLSearchParams} params
 * @returns {Call[]}
 */
export function deepLinkCalls(params) {
  const view = params.get('view');
  if (view === 'resume') return [['open_document', { id: 'resume' }]];
  if (view !== 'projects') return [];
  const project = params.get('project');
  /** @type {Call} */
  const grid = ['show_projects', { layout: 'grid' }];
  return project ? [['focus_project', { id: project }], grid] : [grid];
}

/**
 * The query parameters that describe `state`; null removes a parameter.
 * @param {Pick<UiState, 'overlay' | 'focusedProject'>} state
 * @returns {{view: string | null, project: string | null}}
 */
export function viewParams({ overlay, focusedProject }) {
  if (overlay.kind === 'document') return { view: overlay.id, project: null };
  if (overlay.kind === 'projects') return { view: 'projects', project: focusedProject };
  return { view: null, project: null };
}
