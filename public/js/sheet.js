// Below 1024px the chat panel is a bottom sheet that drags between a collapsed
// input bar and full height.

export const SHEET_QUERY = '(max-width: 1023.98px)';

/** Drags shorter than this count as a tap on the grip. */
const TAP_SLOP_PX = 6;
/** Flicks faster than this (px/ms) settle in their direction regardless of position. */
const FLICK_VELOCITY = 0.4;
/** The header and messages fade out over the last this-many px above the collapsed bar. */
const FADE_PX = 160;

/** @typedef {'collapsed' | 'full'} SheetState */

/**
 * Where a released drag settles.
 * @param {{height: number, collapsedHeight: number, fullHeight: number, velocity: number}} drag
 *   `velocity` is px/ms, positive while the sheet grows.
 * @returns {SheetState}
 */
export function settleSheet({ height, collapsedHeight, fullHeight, velocity }) {
  if (velocity > FLICK_VELOCITY) return 'full';
  if (velocity < -FLICK_VELOCITY) return 'collapsed';
  return height - collapsedHeight > (fullHeight - collapsedHeight) / 2 ? 'full' : 'collapsed';
}

/** Taps, Back and focus have no finger speed; they start at this (px/ms). */
const MIN_START_VELOCITY = 0.8;

/**
 * How long a slide takes. An ease-out cubic starts at 3 × distance / duration,
 * so this picks the duration that starts the slide at the finger's own speed,
 * kept between 200ms and 380ms.
 * @param {number} distance px
 * @param {number} [velocity] px/ms at release
 */
export function slideDuration(distance, velocity = 0) {
  const start = Math.max(Math.abs(velocity), MIN_START_VELOCITY);
  return Math.round(Math.min(380, Math.max(200, (3 * Math.abs(distance)) / start)));
}

/** @param {number} t 0..1 */
const easeOutCubic = (t) => 1 - (1 - t) ** 3;

/**
 * @param {{panel: HTMLElement, grip: HTMLButtonElement, composer: HTMLElement}} elements
 */
export function createSheet({ panel, grip, composer }) {
  const mobile = window.matchMedia(SHEET_QUERY);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  /** @type {SheetState} */
  let state = 'collapsed';
  /** @type {number | null} */
  let frame = null;

  // The grip is pinned over the panel's top padding, so the collapsed bar is
  // that padding plus the composer.
  function collapsedHeight() {
    return parseFloat(getComputedStyle(panel).getPropertyValue('--grip-space')) + composer.offsetHeight;
  }

  // Set on the root so the desk can keep the scene clear of the collapsed sheet.
  function measure() {
    document.documentElement.style.setProperty('--sheet-collapsed', `${collapsedHeight()}px`);
  }

  /** Inline height while moving; the header and messages fade near the bar. @param {number} height */
  function setHeight(height) {
    panel.style.height = `${height}px`;
    const fade = Math.min(1, Math.max(0, (height - collapsedHeight()) / FADE_PX));
    panel.style.setProperty('--sheet-fade', fade.toFixed(3));
  }

  function settle() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    panel.style.height = '';
    panel.style.removeProperty('--sheet-fade');
    panel.dataset.sheet = state;
  }

  /**
   * Slides to `next` from wherever the sheet is now, one frame at a time, so a
   * release carries on from under the finger and nothing in the middle can cancel it.
   * @param {SheetState} next
   * @param {{after?: () => void, velocity?: number}} [options]
   */
  function slideTo(next, { after, velocity = 0 } = {}) {
    state = next;
    grip.setAttribute('aria-expanded', String(next === 'full'));
    grip.setAttribute('aria-label', next === 'full' ? 'Collapse chat' : 'Expand chat');
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;

    const from = panel.getBoundingClientRect().height;
    const to = next === 'full' ? window.innerHeight : collapsedHeight();
    if (reducedMotion.matches || !mobile.matches || Math.abs(to - from) < 1) {
      settle();
      after?.();
      return;
    }
    panel.dataset.sheet = 'moving';
    setHeight(from);
    const duration = slideDuration(to - from, velocity);
    const start = performance.now();
    /** @param {number} now */
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      setHeight(from + (to - from) * easeOutCubic(t));
      if (t < 1) {
        frame = requestAnimationFrame(step);
        return;
      }
      settle();
      after?.();
    };
    frame = requestAnimationFrame(step);
  }

  // Expanding adds a history entry so Back (or the swipe-back gesture)
  // collapses the sheet instead of leaving the page.
  function expand(velocity = 0) {
    if (!mobile.matches || state === 'full') return;
    if (!history.state?.sheet) {
      const base = history.state && typeof history.state === 'object' ? history.state : {};
      history.pushState({ ...base, sheet: true }, '');
    }
    slideTo('full', { velocity });
  }

  // The history step waits until the slide ends: Safari can stall a frame on
  // history.back(), and its popstate is ours, so it is skipped.
  let skipPop = false;
  function collapse(velocity = 0) {
    if (state === 'collapsed') return;
    slideTo('collapsed', {
      velocity,
      after() {
        if (!history.state?.sheet || state !== 'collapsed') return;
        skipPop = true;
        history.back();
      },
    });
  }

  window.addEventListener('popstate', (e) => {
    if (skipPop) {
      skipPop = false;
      return;
    }
    // Desk entries (grid, post) are not a sheet step. Collapsing here would
    // close the chat whenever Back left the reader. While the sheet is expanded
    // its own entry sits on top, so Back still collapses it first.
    if (e.state?.desk && !e.state.sheet) {
      if (state === 'full') slideTo('collapsed');
      return;
    }
    slideTo(e.state?.sheet && mobile.matches ? 'full' : 'collapsed');
  });
  // A reload while expanded leaves a stale entry with the sheet collapsed.
  if (history.state?.sheet) history.replaceState(null, '');

  /** @type {{startY: number, startHeight: number, lastY: number, lastT: number, velocity: number, moved: boolean} | null} */
  let drag = null;

  grip.addEventListener('pointerdown', (e) => {
    if (!mobile.matches) return;
    grip.setPointerCapture(e.pointerId);
    const startHeight = panel.getBoundingClientRect().height;
    drag = { startY: e.clientY, startHeight, lastY: e.clientY, lastT: e.timeStamp, velocity: 0, moved: false };
  });

  grip.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientY - drag.startY) < TAP_SLOP_PX) return;
    if (!drag.moved) {
      drag.moved = true;
      // Catch a sheet that is still sliding where it is.
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      panel.dataset.sheet = 'moving';
    }
    setHeight(Math.min(window.innerHeight, Math.max(collapsedHeight(), drag.startHeight + drag.startY - e.clientY)));
    const dt = e.timeStamp - drag.lastT;
    if (dt > 0) drag.velocity = (drag.lastY - e.clientY) / dt;
    drag.lastY = e.clientY;
    drag.lastT = e.timeStamp;
  });

  /** @param {PointerEvent} e */
  function endDrag(e) {
    if (!drag) return;
    const { moved, velocity } = drag;
    drag = null;
    if (!moved) return;
    const height = panel.getBoundingClientRect().height;
    const target = settleSheet({ height, collapsedHeight: collapsedHeight(), fullHeight: window.innerHeight, velocity });
    // expand()/collapse() return early when the state already matches, but a
    // drag that springs back still has to slide home.
    if (target === state) slideTo(target, { velocity });
    else if (target === 'full') expand(velocity);
    else collapse(velocity);
    if (e.type === 'pointerup') suppressClick = true;
  }

  let suppressClick = false;
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);
  grip.addEventListener('click', () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    if (state === 'full') collapse();
    else expand();
  });

  // Callers pass these as event listeners, so an Event must not become a velocity.

  new ResizeObserver(measure).observe(composer);
  mobile.addEventListener('change', () => {
    if (!mobile.matches) settle();
    measure();
  });
  measure();
  slideTo('collapsed');

  return { expand: () => expand(), collapse: () => collapse() };
}
