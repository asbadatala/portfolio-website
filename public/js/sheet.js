// Below 1024px the chat panel is a bottom sheet that drags between a collapsed
// input bar and full height.

export const SHEET_QUERY = '(max-width: 1023.98px)';

/** Drags shorter than this count as a tap on the grip. */
const TAP_SLOP_PX = 6;
/** Flicks faster than this (px/ms) settle in their direction regardless of position. */
const FLICK_VELOCITY = 0.4;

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

/**
 * @param {{panel: HTMLElement, grip: HTMLButtonElement, composer: HTMLElement}} elements
 */
export function createSheet({ panel, grip, composer }) {
  const mobile = window.matchMedia(SHEET_QUERY);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  /** @type {SheetState} */
  let state = 'collapsed';
  /** @type {ReturnType<typeof setTimeout> | null} */
  let closingTimer = null;

  function collapsedHeight() {
    return grip.offsetHeight + parseFloat(getComputedStyle(grip).marginBottom) + composer.offsetHeight;
  }

  // Set on the root so the desk can keep the scene clear of the collapsed sheet.
  // Below 1024px only; on desktop the var is unused and toggling it is needless work.
  function measure() {
    if (!mobile.matches) {
      document.documentElement.style.removeProperty('--sheet-collapsed');
      return;
    }
    document.documentElement.style.setProperty('--sheet-collapsed', `${collapsedHeight()}px`);
  }

  /** @param {SheetState} next */
  function apply(next) {
    const wasFull = panel.dataset.sheet === 'full' || panel.dataset.sheet === 'dragging';
    state = next;
    if (closingTimer) clearTimeout(closingTimer);
    closingTimer = null;
    grip.setAttribute('aria-expanded', String(next === 'full'));
    grip.setAttribute('aria-label', next === 'full' ? 'Collapse chat' : 'Expand chat');

    if (next === 'full' || !wasFull || reducedMotion.matches || !mobile.matches) {
      panel.dataset.sheet = next;
      return;
    }
    // Keep the header laid out while the height animates down, then drop it.
    panel.dataset.sheet = 'closing';
    const finish = () => {
      if (state === 'collapsed') panel.dataset.sheet = 'collapsed';
    };
    panel.addEventListener('transitionend', finish, { once: true });
    closingTimer = setTimeout(finish, 400);
  }

  // Expanding adds a history entry so Back (or the swipe-back gesture)
  // collapses the sheet instead of leaving the page.
  function expand() {
    if (!mobile.matches || state === 'full') return;
    if (!history.state?.sheet) history.pushState({ sheet: true }, '');
    apply('full');
  }

  function collapse() {
    if (state === 'collapsed') return;
    if (history.state?.sheet) history.back();
    else apply('collapsed');
  }

  window.addEventListener('popstate', (e) => apply(e.state?.sheet && mobile.matches ? 'full' : 'collapsed'));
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
      panel.dataset.sheet = 'dragging';
    }
    const height = Math.min(window.innerHeight, Math.max(collapsedHeight(), drag.startHeight + drag.startY - e.clientY));
    panel.style.height = `${height}px`;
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
    panel.style.height = '';
    const target = settleSheet({ height, collapsedHeight: collapsedHeight(), fullHeight: window.innerHeight, velocity });
    // Restore the pre-drag state first so expand()/collapse() see where the sheet came from.
    panel.dataset.sheet = state;
    if (target === 'full') expand();
    else collapse();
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

  new ResizeObserver(measure).observe(composer);
  mobile.addEventListener('change', () => {
    if (!mobile.matches) apply(state);
    measure();
  });
  measure();
  apply('collapsed');

  return { expand, collapse };
}
