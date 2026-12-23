// Real Back stack for the desk: bare desk, then the projects grid, then a post.
// Entries are tagged `{desk, nav}` so the phone sheet can tell them from its own step.

/**
 * @typedef {'none' | 'document' | 'grid' | 'post'} DeskKind
 * @typedef {{desk: 'none', nav: 0, page?: 'resume'} | {desk: 'grid', nav: 1, project?: string} | {desk: 'post', nav: 2, id: string}} DeskState
 * @typedef {{state: DeskState, url: string}} Step
 * @typedef {{replace: Step, pushes: Step[], landed: {desk: DeskKind, id?: string, project?: string | null}}} SeedPlan
 */

/** @param {string} pathname */
export function postIdFromPath(pathname) {
  const match = /^\/projects\/([^/]+)\/blog\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** @param {string | null | undefined} project */
export function gridUrl(project) {
  return project ? `/?view=projects&project=${encodeURIComponent(project)}` : '/?view=projects';
}

/**
 * How a cold load should rewrite the landing entry, then push the steps above it.
 * A post becomes desk, then grid, then the post, so Back reaches the grid and then the desk.
 * @param {string} href
 * @returns {SeedPlan}
 */
export function seedPlan(href) {
  const url = new URL(href, 'http://localhost');
  const id = postIdFromPath(url.pathname);
  if (id) {
    return {
      replace: { state: { desk: 'none', nav: 0 }, url: '/' },
      pushes: [
        { state: { desk: 'grid', nav: 1 }, url: '/?view=projects' },
        { state: { desk: 'post', nav: 2, id }, url: `/projects/${id}/blog` },
      ],
      landed: { desk: 'post', id },
    };
  }
  if (url.searchParams.get('view') === 'projects') {
    const project = url.searchParams.get('project');
    return {
      replace: { state: { desk: 'none', nav: 0 }, url: '/' },
      pushes: [
        {
          state: project ? { desk: 'grid', nav: 1, project } : { desk: 'grid', nav: 1 },
          url: gridUrl(project),
        },
      ],
      landed: { desk: 'grid', project },
    };
  }
  return {
    replace: {
      state: url.searchParams.get('view') === 'resume' ? { desk: 'none', nav: 0, page: 'resume' } : { desk: 'none', nav: 0 },
      url: `${url.pathname}${url.search}` || '/',
    },
    pushes: [],
    landed: { desk: 'none' },
  };
}

/**
 * History steps from `state` back to `targetNav`. A sheet entry sitting on top counts as one.
 * @param {{nav?: number, sheet?: boolean} | null | undefined} state
 * @param {number} targetNav
 */
export function stepsTo(state, targetNav) {
  const nav = typeof state?.nav === 'number' ? state.nav : 0;
  const extra = state?.sheet ? 1 : 0;
  return Math.max(0, nav - targetNav + extra);
}

/**
 * @typedef {{desk: DeskKind, id?: string, project?: string | null}} Landed
 * @typedef {{
 *   seed: (href: string) => Landed,
 *   follow: (state: import('./store.js').UiState, previous: import('./store.js').UiState) => void,
 *   hold: (fn: () => void | Promise<void>) => void | Promise<void>,
 *   backOne: () => Promise<void>,
 * }} DeskHistory
 */

/**
 * @param {{apply: (landed: Landed) => void}} options
 * @returns {DeskHistory}
 */
export function createDeskHistory({ apply }) {
  let applying = false;
  let suppress = 0;
  /** Whether the last retreat() was to the bare desk. */
  let homeward = false;

  /**
   * @param {DeskState} state
   * @param {string} url
   * @param {boolean} push
   */
  function commit(state, url, push) {
    const sheet = Boolean(history.state?.sheet);
    if (sheet && push) {
      // Keep the sheet entry on top, so Back still collapses the chat first.
      history.replaceState(state, '', url);
      history.pushState({ ...state, sheet: true }, '', url);
      return;
    }
    if (push) history.pushState(state, '', url);
    else history.replaceState(sheet ? { ...state, sheet: true } : state, '', url);
  }

  /** @param {number} targetNav */
  function retreat(targetNav) {
    const steps = stepsTo(history.state, targetNav);
    if (steps <= 0) {
      if (targetNav === 0 && (location.pathname !== '/' || location.search)) {
        history.replaceState({ desk: 'none', nav: 0 }, '', '/');
      }
      return;
    }
    suppress += 1;
    homeward = targetNav === 0;
    history.go(-steps);
  }

  /** @param {string} id */
  function openPost(id) {
    if (history.state?.desk === 'post' && history.state.id === id) return;
    if ((history.state?.nav ?? 0) < 1 || history.state?.desk === 'none') {
      commit({ desk: 'grid', nav: 1 }, '/?view=projects', true);
    }
    const url = `/projects/${id}/blog`;
    const replace = history.state?.desk === 'post';
    commit({ desk: 'post', nav: 2, id }, url, !replace);
  }

  window.addEventListener('popstate', () => {
    if (suppress) {
      suppress -= 1;
      // Going home over the résumé's entry: it is the bare desk now.
      if (homeward && history.state?.page) history.replaceState({ desk: 'none', nav: 0 }, '', '/');
      return;
    }
    const state = history.state;
    if (!state || state.sheet) return;
    applying = true;
    try {
      if (state.desk === 'post' && state.id) apply({ desk: 'post', id: state.id });
      else if (state.desk === 'grid') apply({ desk: 'grid', project: state.project ?? null });
      // The résumé shares the desk's entry. Pulling the phone's chat down lands here too, and must not close it.
      else apply({ desk: state.page === 'resume' ? 'document' : 'none' });
    } finally {
      applying = false;
    }
  });

  return {
    seed(href) {
      const plan = seedPlan(href);
      history.replaceState(plan.replace.state, '', plan.replace.url);
      for (const step of plan.pushes) history.pushState(step.state, '', step.url);
      return plan.landed;
    },
    /**
     * Push or replace so the address matches a store change the visitor just made.
     * Popstate-driven changes pass through `hold` and must not push again.
     * @param {import('./store.js').UiState} state
     * @param {import('./store.js').UiState} previous
     */
    follow(state, previous) {
      if (applying) return;
      const next = state.overlay;
      const prev = previous.overlay;
      if (next.kind === 'post' && (prev.kind !== 'post' || prev.id !== next.id)) {
        openPost(next.id);
        return;
      }
      if (prev.kind === 'post' && next.kind === 'projects') {
        retreat(1);
        return;
      }
      if (next.kind === 'projects' && prev.kind !== 'projects') {
        const project = state.focusedProject;
        commit(
          project ? { desk: 'grid', nav: 1, project } : { desk: 'grid', nav: 1 },
          gridUrl(project),
          true,
        );
        return;
      }
      if (next.kind === 'projects' && state.focusedProject !== previous.focusedProject) {
        const project = state.focusedProject;
        commit(
          project ? { desk: 'grid', nav: 1, project } : { desk: 'grid', nav: 1 },
          gridUrl(project),
          false,
        );
        return;
      }
      if ((prev.kind === 'post' || prev.kind === 'projects') && next.kind === 'none') {
        retreat(0);
        return;
      }
      if (next.kind === 'document') {
        history.replaceState({ desk: 'none', nav: 0, page: 'resume' }, '', '/?view=resume');
        return;
      }
      if (prev.kind === 'document' && next.kind === 'none') {
        history.replaceState({ desk: 'none', nav: 0 }, '', '/');
      }
    },
    /** Keep follow() from pushing while `fn` applies a URL we already seeded. */
    hold(fn) {
      applying = true;
      /** @type {unknown} */
      let result;
      try {
        result = fn();
      } catch (error) {
        applying = false;
        throw error;
      }
      if (result instanceof Promise) {
        return result.finally(() => {
          applying = false;
        });
      }
      applying = false;
    },
    backOne() {
      return new Promise((resolve) => {
        const done = () => {
          window.removeEventListener('popstate', done);
          resolve();
        };
        window.addEventListener('popstate', done);
        history.back();
      });
    },
  };
}
