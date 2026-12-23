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
 * @property {{id: string, title: string, links: Record<string, string>}[]} projects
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
 * @property {(text: string, offered: boolean) => void} showChip  `offered` when a link waits for the visitor's click
 * @property {() => number} [now]
 * @property {(href: string) => Promise<void>} [preparePost]  Loads the article before the reader opens
 */

/** @typedef {Record<string, string>} Args */
/** @typedef {{status: string, url?: string}} RunOutcome */
/**
 * @typedef {object} ActionEntry
 * @property {(content: Content | null) => Record<string, string[]>} params  Allowed values per argument
 * @property {(args: Args, env: ActionEnv, source: Source) => Promise<RunOutcome>} run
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

/** A path on this site. `//host` and `/\host` are another origin. @param {string} url */
export function isSitePath(url) {
  return typeof url === 'string' && /^\/(?![/\\])/.test(url);
}

/** @param {string} url */
export function isVideoPath(url) {
  return typeof url === 'string' && /\.(?:mp4|webm|mov)(?:$|[?#])/i.test(url);
}

/** Project ids whose blog is a page on this site, opened with open_post rather than a new tab. @param {Content | null} content */
export function blogSlugs(content) {
  if (!content) return [];
  return content.projects.filter((project) => isSitePath(project.links.blog)).map((project) => project.id);
}

/** @param {Content | null} content */
export function linkTargets(content) {
  if (!content) return [];
  const profile = PROFILE_LINK_TARGETS.filter((key) => content.profile.links[key]);
  const projects = content.projects.flatMap((project) =>
    Object.entries(project.links)
      .filter(([kind, url]) => !(kind === 'blog' && isSitePath(url)))
      .filter(([kind, url]) => !(kind === 'demo' && isSitePath(url) && isVideoPath(url)))
      .map(([kind]) => `${project.id}.${kind}`),
  );
  return [...profile, ...projects];
}

/** @param {Content} content @param {string} target @returns {string | undefined} */
export function resolveLink(content, target) {
  const [projectId, kind] = target.split('.');
  if (kind === undefined) return content.profile.links[target];
  return content.projects.find((project) => project.id === projectId)?.links[kind];
}

const LINK_NAMES = /** @type {Record<string, string>} */ ({
  github: 'GitHub',
  linkedin: 'LinkedIn',
  spotify: 'Spotify',
  visit: 'the site',
  demo: 'the demo',
  blog: 'the blog post',
  code: 'the code',
});

/**
 * What a link target opens, for the link offered when the browser blocks a new tab.
 * @param {Content} content @param {string} target  e.g. `linkedin` or `how-close.visit`
 */
export function linkName(content, target) {
  const [projectId, kind] = target.split('.');
  if (kind === undefined) return LINK_NAMES[target] ?? target;
  const title = content.projects.find((project) => project.id === projectId)?.title ?? projectId;
  return `${LINK_NAMES[kind] ?? kind} for ${title}`;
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

/** What a finished step reads as. */
const STEP_LABELS = /** @type {Record<string, string>} */ ({
  open_document: 'Opened the résumé',
  show_projects: 'Opened projects',
  focus_project: 'Pointed out the project',
  open_post: 'Opened the post',
  close_post: 'Went back to projects',
  close_overlay: 'Cleared the desk',
  download: 'Downloaded the résumé',
  start_voice: 'Started the call',
  end_voice: 'Ended the call',
});

/**
 * A chip's text in plain words, e.g. `open_link("linkedin") · 12ms` → "Opened LinkedIn".
 * A link that is only offered hasn't opened yet, so it says so: "Found the LinkedIn link".
 * @param {string} chip  From chipText()
 * @param {boolean} [offered]
 */
export function stepLabel(chip, offered = false) {
  const [, name = '', target = ''] = chip.match(/^(\w+)\((?:"([^"]*)")?/) ?? [];
  if (name === 'open_link') {
    const link = LINK_NAMES[target.split('.').at(-1) ?? ''] ?? 'the link';
    if (!offered) return `Opened ${link}`;
    if (link === 'the link') return 'Found the link';
    return PROFILE_LINK_TARGETS.includes(target) ? `Found the ${link} link` : `Found the link to ${link}`;
  }
  return STEP_LABELS[name] ?? 'Done';
}

/**
 * Runs what the visitor clicks. The chat stays quiet about it, since they just watched it happen;
 * the agent still hears of it as an event with the next message.
 * @param {{runAction: ReturnType<typeof createActions>['runAction']}} options
 */
export function createUiClick({ runAction }) {
  /**
   * @param {string} name
   * @param {Args} args
   * @returns {Promise<ActionResult>}
   */
  return function runUiClick(name, args) {
    return runAction(name, args, { source: 'click' });
  };
}

const noParams = () => ({});

/** @type {Record<string, ActionEntry>} */
export const registry = {
  open_document: {
    params: (content) => ({ id: content ? Object.keys(content.documents) : [] }),
    async run({ id }, { store, settle }) {
      const before = store.getState();
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'document', id: /** @type {'resume'} */ (id) } });
      if (store.getState() === before) return { status: 'already_open' };
      await settle('document');
      return { status: 'opened' };
    },
  },

  show_projects: {
    params: () => ({ layout: ['grid'] }),
    async run(_args, { store, settle }) {
      const before = store.getState();
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'projects', layout: 'grid' } });
      if (store.getState() === before) return { status: 'already_open' };
      await settle('projects');
      return { status: 'opened' };
    },
  },

  focus_project: {
    params: (content) => ({ id: content ? content.projects.map((project) => project.id) : [] }),
    async run({ id }, { store, settle }) {
      const before = store.getState();
      store.dispatch({ type: 'project/focus', id });
      if (store.getState() === before) return { status: 'already_focused' };
      if (before.overlay.kind !== 'projects') await settle('projects');
      return { status: 'focused' };
    },
  },

  close_overlay: {
    params: noParams,
    async run(_args, { store, settle }) {
      const { kind } = store.getState().overlay;
      if (kind === 'none') return { status: 'already_closed' };
      store.dispatch({ type: 'overlay/close' });
      await settle(kind);
      return { status: 'closed' };
    },
  },

  open_post: {
    params: (content) => ({ slug: blogSlugs(content) }),
    async run({ slug }, { store, settle, preparePost, getContent }) {
      const href = getContent()?.projects.find((project) => project.id === slug)?.links.blog;
      if (preparePost && href) await preparePost(href);
      const before = store.getState();
      if (before.overlay.kind === 'post' && before.overlay.id === slug) return { status: 'already_open' };
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'post', id: slug } });
      await settle('post');
      return { status: 'opened' };
    },
  },

  close_post: {
    params: noParams,
    async run(_args, { store, settle }) {
      const before = store.getState();
      if (before.overlay.kind === 'projects') return { status: 'already_closed' };
      const fromPost = before.overlay.kind === 'post' ? before.overlay.id : null;
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'projects', layout: 'grid' } });
      await settle('projects');
      if (fromPost && typeof document !== 'undefined') {
        const blog = document.querySelector(`#projects-overlay [data-project="${fromPost}"] a[data-kind="blog"]`);
        if (blog instanceof HTMLElement) blog.focus({ preventScroll: true });
      }
      return { status: 'closed' };
    },
  },

  open_link: {
    params: (content) => ({ target: linkTargets(content) }),
    async run({ target }, { getContent, openUrl }, source) {
      const url = /** @type {string} */ (resolveLink(/** @type {Content} */ (getContent()), target));
      // After async chat the browser blocks window.open; the visitor opens the link from its bubble.
      if (source === 'llm' || source === 'fallback') return { status: 'needs_click', url };
      return { status: openUrl(url) ? 'opened' : 'needs_click', url };
    },
  },

  download: {
    params: (content) => ({ id: content ? Object.keys(content.documents) : [] }),
    async run({ id }, { getContent, downloadFile }) {
      downloadFile(/** @type {Content} */ (getContent()).documents[id].pdf);
      return { status: 'started' };
    },
  },

  start_voice: {
    params: noParams,
    async run(_args, { store, startVoice }) {
      if (store.getState().mode === 'voice') return { status: 'already_on' };
      if (!(await startVoice())) throw new Error('the call did not start');
      return { status: 'started' };
    },
  },

  end_voice: {
    params: noParams,
    async run(_args, { store, endVoice }) {
      if (store.getState().mode === 'text') return { status: 'already_off' };
      endVoice();
      return { status: 'ended' };
    },
  },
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
   * @param {{source: Source}} options
   * @returns {Promise<ActionResult>}
   */
  async function runAction(name, args, { source }) {
    const t0 = now();
    const entry = Object.hasOwn(registry, name) ? registry[name] : undefined;
    if (!entry) return { ok: false, error: `unknown action "${name}"` };
    const error = validateArgs(entry.params(env.getContent()), args);
    if (error) return { ok: false, error };
    const valid = /** @type {Args} */ (args);

    /** @type {RunOutcome} */
    let outcome;
    try {
      outcome = await entry.run(valid, env, source);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    const latencyMs = now() - t0;

    if (CHIP_SOURCES.has(source)) env.showChip(chipText(name, valid, latencyMs), outcome.status === 'needs_click');
    if (EVENT_SOURCES.has(source)) {
      env.store.dispatch({
        type: 'events/push',
        event: { source, action: name, args: valid },
      });
    }
    return { ok: true, latencyMs, ...outcome };
  }

  return { runAction };
}
