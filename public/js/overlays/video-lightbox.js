// Compact centered lightbox for project demo videos and embedded posts (not the blog reader sheet).

/**
 * @param {object} options
 * @param {HTMLElement} options.root
 */
export function createVideoLightbox({ root }) {
  const panel = /** @type {HTMLElement} */ (root.querySelector('.video-lightbox-panel'));
  const video = /** @type {HTMLVideoElement} */ (root.querySelector('.video-lightbox-video'));
  const embed = /** @type {HTMLIFrameElement} */ (root.querySelector('.video-lightbox-embed'));
  const closeBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.video-lightbox-close'));
  /** @type {HTMLElement | null} */
  let returnFocus = null;
  let open = false;
  /** @type {'video' | 'embed'} */
  let mode = 'video';

  function unloadVideo() {
    video.pause();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
    video.hidden = true;
  }

  function unloadEmbed() {
    embed.removeAttribute('src');
    embed.hidden = true;
  }

  function close() {
    if (!open) return false;
    open = false;
    const returnTo = returnFocus;
    returnFocus = null;
    root.removeAttribute('data-open');
    panel.removeAttribute('data-mode');
    root.inert = true;
    document.documentElement.classList.remove('video-lightbox-locked');
    unloadVideo();
    unloadEmbed();
    mode = 'video';
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    return true;
  }

  /**
   * @param {{kind?: 'video' | 'embed', src: string, poster?: string, label?: string}} payload
   * @param {HTMLElement} [trigger]
   */
  function openLightbox(payload, trigger) {
    const kind = payload.kind ?? 'video';
    returnFocus = trigger ?? null;
    open = true;
    mode = kind;
    if (payload.label) root.setAttribute('aria-label', payload.label);
    else root.removeAttribute('aria-label');
    document.documentElement.classList.add('video-lightbox-locked');
    root.inert = false;
    root.setAttribute('data-open', '');
    panel.setAttribute('data-mode', kind);

    unloadVideo();
    unloadEmbed();

    if (kind === 'embed') {
      embed.hidden = false;
      embed.src = payload.src;
    } else {
      video.hidden = false;
      if (payload.poster) video.poster = payload.poster;
      else video.removeAttribute('poster');
      video.src = payload.src;
      void video.play().catch(() => {});
    }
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
    const focusable =
      mode === 'embed' ? [closeBtn, embed] : [closeBtn, video];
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