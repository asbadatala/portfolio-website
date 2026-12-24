// A status line above the message box, for things that aren't part of the conversation, such as a
// call that couldn't start.

/** @param {HTMLElement} el @param {{onDismiss?: () => void}} [options] */
export function createNotice(el, { onDismiss } = {}) {
  const text = /** @type {HTMLElement} */ (el.querySelector('.notice-text'));
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;

  function hide() {
    el.hidden = true;
    clearTimeout(timer);
  }

  /**
   * Stays until it is dismissed or the visitor moves on, unless it is given a duration.
   * @param {string} message
   * @param {number} [durationMs]
   */
  function show(message, durationMs) {
    text.textContent = message;
    el.hidden = false;
    clearTimeout(timer);
    if (durationMs) timer = setTimeout(hide, durationMs);
  }

  el.querySelector('.notice-close')?.addEventListener('click', () => {
    hide();
    onDismiss?.();
  });

  return { show, hide };
}
