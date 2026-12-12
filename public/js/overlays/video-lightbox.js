// Compact centered lightbox for project demo videos (not the blog reader sheet).

/**
 * @param {object} options
 * @param {HTMLElement} options.root
 */
export function createVideoLightbox({ root }) {
  const video = /** @type {HTMLVideoElement} */ (root.querySelector('.video-lightbox-video'));
  const closeBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.video-lightbox-close'));
  /** @type {HTMLElement | null} */
  let returnFocus = null;
  let open = false;

  function unloadVideo() {
    video.pause();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
  }

  function close() {
    if (!open) return false;
    open = false;
    const returnTo = returnFocus;
    returnFocus = null;
    root.removeAttribute('data-open');
    root.inert = true;
    document.documentElement.classList.remove('video-lightbox-locked');
    unloadVideo();
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    return true;
  }

  /**
   * @param {{src: string, poster?: string, label?: string}} demo
   * @param {HTMLElement} [trigger]
   */
  function openDemo(demo, trigger) {
    returnFocus = trigger ?? null;
    open = true;
    if (demo.label) root.setAttribute('aria-label', demo.label);
    else root.removeAttribute('aria-label');
    document.documentElement.classList.add('video-lightbox-locked');
    root.inert = false;
    root.setAttribute('data-open', '');
    if (demo.poster) video.poster = demo.poster;
    else video.removeAttribute('poster');
    video.src = demo.src;
    void video.play().catch(() => {});
    closeBtn.focus({ preventScroll: true });
  }

  closeBtn.addEventListener('click', () => {
    close();
  });

  root.addEventListener('click', (e) => {
    if (!open || e.target !== root) return;
    close();
  });

  root.addEventListener('keydown', (e) => {
    if (!open || e.key !== 'Tab') return;
    const focusable = [closeBtn, video];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  return { open: openDemo, close };
}