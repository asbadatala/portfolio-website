// The action registry: every way of changing the page (LLM tool calls, slash
// commands, suggestion fallbacks, overlay buttons, deep links) runs through
// runAction(), so they all validate, act and report the same way.

/** @typedef {import('./store.js').Store} Store */
/** @typedef {import('./store.js').Source} Source */
/** @typedef {import('./store.js').Overlay} Overlay */

/**
 * The parts of public/content/portfolio.json the registry reads.
 * @typedef {object} Content
 * @property {{links: Record<string, string>}} profile
 * @property {Record<string, {pdf: string}>} documents
 * @property {{id: string, links: Record<string, string>}[]} projects
 */

/**
 * What actions may touch. The browser supplies the real ones; tests supply fakes.
 * @typedef {object} ActionEnv
 * @property {Store} store
 * @property {() => Content | null} getContent  null until the content file has loaded
 * @property {(overlay: Exclude<Overlay['kind'], 'none'>) => Promise<void>} settle  Resolves once that overlay has finished animating
 * @property {(url: string) => boolean} openUrl  false when the browser blocked the new tab
 * @property {(url: string) => void} downloadFile
 * @property {() => Promise<boolean>} startVoice  false when the call didn't start
 * @property {() => void} endVoice
 * @property {(text: string) => void} showChip
 * @property {() => number} [now]
 */

/** @typedef {Record<string, string>} Args */
/** @typedef {{status: string, url?: string}} RunOutcome */
/**
 * @typedef {object} ActionEntry
 * @property {(content: Content | null) => Record<string, string[]>} params  Allowed values per argument
 * @property {(args: Args, env: ActionEnv) => Promise<RunOutcome>} run
 * @property {(args: Args) => string} describe  The call as the tool-step chip shows it
 */
/**
 * @typedef {{ok: true, status: string, latencyMs: number, url?: string}
 *   | {ok: false, error: string}} ActionResult
 */

/** Profile links the agent can open; `site` is the page the visitor is already on. */
export const PROFILE_LINK_TARGETS = ['github', 'linkedin', 'spotify'];

/** Sources whose result the visitor sees as a tool-step chip. */
const CHIP_SOURCES = new Set(['llm', 'slash', 'fallback']);
/** Sources the LLM didn't see, so the next chat request reports them. */
const EVENT_SOURCES = new Set(['slash', 'click', 'fallback']);

/** @param {Content | null} content */
export function linkTargets(content) {
  if (!content) return [];
  const profile = PROFILE_LINK_TARGETS.filter((key) => content.profile.links[key]);
  const projects = content.projects.flatMap((project) =>
    Object.keys(project.links).map((kind) => `${project.id}.${kind}`),
  );
  return [...profile, ...projects];
}

/** @param {Content} content @param {string} target @returns {string | undefined} */
export function resolveLink(content, target) {
  const [projectId, kind] = target.split('.');
  if (kind === undefined) return content.profile.links[target];
  return content.projects.find((project) => project.id === projectId)?.links[kind];
}

/** @param {string} name @param {Args} args */
export function describeCall(name, args) {
  return `${name}(${Object.values(args)
    .map((value) => JSON.stringify(value))
    .join(', ')})`;
}

/** @param {string} name @param {Args} args @param {number} latencyMs */
export function chipText(name, args, latencyMs) {
  return `${describeCall(name, args)} · ${Math.round(latencyMs)}ms`;
}

/**
 * @param {string} name
 * @param {Omit<ActionEntry, 'describe'>} entry
 * @returns {ActionEntry}
 */
function define(name, entry) {
  return { ...entry, describe: (args) => describeCall(name, args) };
}

const noParams = () => ({});

/** @type {Record<string, ActionEntry>} */
export const registry = {
  open_document: define('open_document', {
    params: (content) => ({ id: content ? Object.keys(content.documents) : [] }),
    async run({ id }, { store, settle }) {
      const before = store.getState();
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'document', id: /** @type {'resume'} */ (id) } });
      if (store.getState() === before) return { status: 'already_open' };
      await settle('document');
      return { status: 'opened' };
    },
  }),

  show_projects: define('show_projects', {
    params: () => ({ layout: ['grid'] }),
    async run(_args, { store, settle }) {
      const before = store.getState();
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'projects', layout: 'grid' } });
      if (store.getState() === before) return { status: 'already_open' };
      await settle('projects');
      return { status: 'opened' };
    },
  }),

  focus_project: define('focus_project', {
    params: (content) => ({ id: content ? content.projects.map((project) => project.id) : [] }),
    async run({ id }, { store, settle }) {
      const before = store.getState();
      store.dispatch({ type: 'project/focus', id });
      if (store.getState() === before) return { status: 'already_focused' };
      if (before.overlay.kind !== 'projects') await settle('projects');
      return { status: 'focused' };
    },
  }),

  close_overlay: define('close_overlay', {
    params: noParams,
    async run(_args, { store, settle }) {
      const { kind } = store.getState().overlay;
      if (kind === 'none') return { status: 'already_closed' };
      store.dispatch({ type: 'overlay/close' });
      await settle(kind);
      return { status: 'closed' };
    },
  }),

  open_link: define('open_link', {
    params: (content) => ({ target: linkTargets(content) }),
    async run({ target }, { getContent, openUrl }) {
      const url = /** @type {string} */ (resolveLink(/** @type {Content} */ (getContent()), target));
      // Outside a click the browser may block the tab; the caller then offers the link to click.
      return { status: openUrl(url) ? 'opened' : 'needs_click', url };
    },
  }),

  download: define('download', {
    params: (content) => ({ id: content ? Object.keys(content.documents) : [] }),
    async run({ id }, { getContent, downloadFile }) {
      downloadFile(/** @type {Content} */ (getContent()).documents[id].pdf);
      return { status: 'started' };
    },
  }),

  start_voice: define('start_voice', {
    params: noParams,
    async run(_args, { store, startVoice }) {
      if (store.getState().mode === 'voice') return { status: 'already_on' };
      if (!(await startVoice())) throw new Error('the call did not start');
      return { status: 'started' };
    },
  }),

  end_voice: define('end_voice', {
    params: noParams,
    async run(_args, { store, endVoice }) {
      if (store.getState().mode === 'text') return { status: 'already_off' };
      endVoice();
      return { status: 'ended' };
    },
  }),
};

/**
 * Why `args` doesn't fit `params`, or null when it does.
 * @param {Record<string, string[]>} params
 * @param {unknown} args
 * @returns {string | null}
 */
export function validateArgs(params, args) {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return 'arguments must be an object';
  const given = /** @type {Record<string, unknown>} */ (args);
  for (const key of Object.keys(given)) {
    if (!(key in params)) return `unexpected argument "${key}"`;
  }
  for (const [key, allowed] of Object.entries(params)) {
    const value = given[key];
    if (typeof value !== 'string' || !allowed.includes(value)) {
      return `"${key}" must be one of: ${allowed.length ? allowed.join(', ') : '(none yet, content not loaded)'}`;
    }
  }
  return null;
}

/** @param {ActionEnv} env */
export function createActions(env) {
  const now = env.now ?? (() => performance.now());

  /**
   * Validates, runs and reports one action. A chip appears only for a real,
   * successful run, with the latency measured here.
   * @param {string} name
   * @param {unknown} args
   * @param {{source: Source, label?: string}} options  `label` names what the visitor used, e.g. "Put it back"
   * @returns {Promise<ActionResult>}
   */
  async function runAction(name, args, { source, label }) {
    const t0 = now();
    const entry = Object.hasOwn(registry, name) ? registry[name] : undefined;
    if (!entry) return { ok: false, error: `unknown action "${name}"` };
    const error = validateArgs(entry.params(env.getContent()), args);
    if (error) return { ok: false, error };
    const valid = /** @type {Args} */ (args);

    /** @type {RunOutcome} */
    let outcome;
    try {
      outcome = await entry.run(valid, env);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    const latencyMs = now() - t0;

    if (CHIP_SOURCES.has(source)) env.showChip(chipText(name, valid, latencyMs));
    if (EVENT_SOURCES.has(source)) {
      env.store.dispatch({
        type: 'events/push',
        event: { source, action: name, args: valid, label: label ?? entry.describe(valid) },
      });
    }
    return { ok: true, latencyMs, ...outcome };
  }

  return { runAction };
}
