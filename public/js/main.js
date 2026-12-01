import { createActions } from './actions.js';
import { createChat } from './chat.js';
import { createDesk } from './desk.js';
import { createNotice } from './notice.js';
import { createResumeOverlay } from './overlays/resume.js';
import { afterTransition } from './overlays/settle.js';
import { createSheet, SHEET_QUERY } from './sheet.js';
import { createStore, reducer } from './store.js';
import { createVoice } from './voice.js';

/** @typedef {import('./store.js').Overlay} Overlay */

/** @template {HTMLElement} T @param {string} id @returns {T} */
function byId(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing`);
  return /** @type {T} */ (el);
}

function generateSessionId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const sessionId = generateSessionId();
const getSessionId = () => sessionId;

const panel = byId('panel');
const input = /** @type {HTMLInputElement} */ (byId('chat-input'));
const talkBtn = /** @type {HTMLButtonElement} */ (byId('talk-btn'));
const micBtn = /** @type {HTMLButtonElement} */ (byId('mic-btn'));
const rateLimitBadge = byId('rate-limit-badge');

const store = createStore(reducer);
/** @type {import('./actions.js').Content | null} */
let content = null;

const deskEl = byId('desk');
const resumeRoot = byId('resume-overlay');
const desk = createDesk(deskEl);
const notice = createNotice(byId('notice'));
const sheet = createSheet({
  panel,
  grip: /** @type {HTMLButtonElement} */ (byId('sheet-grip')),
  composer: byId('composer'),
});

const chat = createChat({
  messages: byId('chat-messages'),
  tryAsking: byId('try-asking'),
  live: byId('chat-live'),
  form: /** @type {HTMLFormElement} */ (byId('chat-form')),
  input,
  sendBtn: /** @type {HTMLButtonElement} */ (byId('chat-send-btn')),
  getSessionId,
  notify: notice.show,
  onSend: sheet.expand,
});

input.addEventListener('focus', sheet.expand);

const voice = createVoice({
  waveform: byId('voice-waveform'),
  muteBtn: /** @type {HTMLButtonElement} */ (byId('mute-btn')),
  getSessionId,
  notify: notice.show,
  hideNotice: notice.hide,
  onRateLimit: (limited) => {
    rateLimitBadge.hidden = !limited;
  },
  onHangUp: (reason) => {
    store.dispatch({ type: 'mode/set', mode: 'text' });
    if (reason) notice.show(reason, 6000);
    desk.callEnded();
  },
});

/** @returns {Promise<boolean>} whether the call started */
async function startCall() {
  if (voice.inCall) return true;
  store.dispatch({ type: 'mode/set', mode: 'voice' });
  desk.callStarted();
  try {
    await voice.start();
    return true;
  } catch (error) {
    store.dispatch({ type: 'mode/set', mode: 'text' });
    desk.reset();
    const userFacing = /** @type {{userFacing?: boolean}} */ (error).userFacing;
    notice.show(
      userFacing && error instanceof Error ? error.message : "Couldn't start the call. Please try again in a moment.",
      7000,
    );
    return false;
  }
}

const { runAction } = createActions({
  store,
  getContent: () => content,
  // The résumé is the only overlay until the projects grid lands.
  settle: () => afterTransition(resumeRoot),
  openUrl(url) {
    const tab = window.open(url, '_blank');
    if (!tab) return false;
    tab.opener = null;
    return true;
  },
  downloadFile(url) {
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  },
  startVoice: startCall,
  endVoice: () => voice.hangUp(),
  showChip: chat.addToolStep,
});

/** @type {Record<string, [string, Record<string, string>]>} */
const VIEWS = { resume: ['open_document', { id: 'resume' }] };

/** @param {Overlay} overlay */
function viewOf(overlay) {
  return overlay.kind === 'document' ? overlay.id : null;
}

/**
 * Keeps `?view=` in step with the open overlay, so the address can be shared.
 * @param {Overlay} overlay
 */
function syncViewParam(overlay) {
  const url = new URL(location.href);
  const view = viewOf(overlay);
  if (view) url.searchParams.set('view', view);
  else url.searchParams.delete('view');
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}

const mobile = window.matchMedia(SHEET_QUERY);
// Below 1024px an overlay covers the whole screen, chat included.
function syncPanelInert() {
  panel.inert = mobile.matches && store.getState().overlay.kind !== 'none';
}
mobile.addEventListener('change', syncPanelInert);

store.subscribe((state, previous) => {
  if (state.mode !== previous.mode) {
    const inCall = state.mode === 'voice';
    panel.dataset.mode = state.mode;
    talkBtn.setAttribute('aria-disabled', String(inCall));
    micBtn.setAttribute('aria-disabled', String(inCall));
  }
  if (state.overlay !== previous.overlay) {
    deskEl.dataset.overlay = state.overlay.kind;
    syncViewParam(state.overlay);
    syncPanelInert();
  }
});

/** @param {string} label */
function startVoiceFrom(label) {
  if (store.getState().mode === 'voice') return;
  runAction('start_voice', {}, { source: 'click', label });
}

talkBtn.addEventListener('click', () => startVoiceFrom('Talk to the agent'));
micBtn.addEventListener('click', () => startVoiceFrom('Microphone'));
byId('end-call-btn').addEventListener('click', () => runAction('end_voice', {}, { source: 'click', label: 'End call' }));

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || store.getState().overlay.kind === 'none') return;
  e.preventDefault();
  runAction('close_overlay', {}, { source: 'click', label: 'Esc' });
});

// Must match the preload's crossorigin="anonymous", or the browser fetches the file twice.
fetch('/content/portfolio.json', { credentials: 'same-origin' })
  .then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  })
  .then((data) => {
    content = data;
    createResumeOverlay({ root: resumeRoot, content: data, store, runAction });
    const view = new URLSearchParams(location.search).get('view');
    if (view && Object.hasOwn(VIEWS, view)) {
      const [name, args] = VIEWS[view];
      runAction(name, args, { source: 'deeplink' });
    }
  })
  // Chat and voice don't need the content file; only the overlays wait for it.
  .catch((error) => console.error('Content file failed to load:', error));
