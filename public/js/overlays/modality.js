/**
 * Below 1024px an open overlay covers the whole screen, chat included, so the
 * chat goes inert and the overlays are modal dialogs. On desktop the chat stays
 * usable beside them (frame 02), so they are not modal there.
 * @param {object} options
 * @param {boolean} options.fullScreen  Whether overlays cover the chat at this width
 * @param {boolean} options.overlayOpen
 * @param {{inert: boolean}} options.panel
 * @param {Pick<Element, 'setAttribute' | 'removeAttribute'>[]} options.overlays
 */
export function syncModality({ fullScreen, overlayOpen, panel, overlays }) {
  panel.inert = fullScreen && overlayOpen;
  for (const overlay of overlays) {
    if (fullScreen) overlay.setAttribute('aria-modal', 'true');
    else overlay.removeAttribute('aria-modal');
  }
}
