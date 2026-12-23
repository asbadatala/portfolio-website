import { SHEET_QUERY } from './sheet.js';

/**
 * The typing loop that plays over the desk's still picture, which is its first frame.
 * Without it (reduced motion, data saver, or a browser that refuses to autoplay) the still simply stays.
 * @param {{video: HTMLVideoElement, store: Pick<ReturnType<typeof import('./store.js').createStore>, 'getState' | 'subscribe'>}} options
 */
export function createDeskLoop({ video, store }) {
  const mobile = window.matchMedia(SHEET_QUERY);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const connection = /** @type {{connection?: {saveData?: boolean}}} */ (navigator).connection;

  function sync() {
    const { mode, overlay } = store.getState();
    video.hidden = reducedMotion.matches || Boolean(connection?.saveData);
    // He stops typing during a call, and behind anything open over the desk.
    if (video.hidden || mode === 'voice' || overlay.kind !== 'none') {
      video.pause();
      return;
    }
    const src = /** @type {string} */ (mobile.matches ? video.dataset.srcMobile : video.dataset.src);
    if (video.getAttribute('src') !== src) video.src = src;
    video.play().catch(() => {});
  }

  store.subscribe((state, previous) => {
    if (state.mode !== previous.mode || state.overlay !== previous.overlay) sync();
  });
  mobile.addEventListener('change', sync);
  reducedMotion.addEventListener('change', sync);
  sync();
}
