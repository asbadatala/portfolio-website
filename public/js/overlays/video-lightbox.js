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
    video.hidden = true;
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
   * @param {{src: string, poster?: string, label?: string}} payload
   * @param {HTMLElement} [trigger]
   */
  function openLightbox(payload, trigger) {
    returnFocus = trigger ?? null;
    open = true;
    if (payload.label) root.setAttribute('aria-label', payload.label);
    else root.removeAttribute('aria-label');
    document.documentElement.classList.add('video-lightbox-locked');
    root.inert = false;
    root.setAttribute('data-open', '');

    unloadVideo();
    video.hidden = false;
    if (payload.poster) video.poster = payload.poster;
    video.src = payload.src;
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

  return { open: openLightbox, close };
}