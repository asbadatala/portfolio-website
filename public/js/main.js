import { createActions, linkName } from './actions.js';
import { createChat } from './chat.js';
import { createDesk } from './desk.js';
import { createNotice } from './notice.js';
import { syncModality } from './overlays/modality.js';
import { createProjectsOverlay } from './overlays/projects.js';
import { createResumeOverlay } from './overlays/resume.js';
import { afterTransition } from './overlays/settle.js';
import { createSheet, SHEET_QUERY } from './sheet.js';
import { createSlashMenu } from './slash.js';
import { createStore, reducer } from './store.js';
import { createSuggestions, suggestionsFor } from './suggestions.js';
import { deepLinkCalls, viewParams } from './views.js';
import { createVoice } from './voice.js';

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
const projectsRoot = byId('projects-overlay');
const overlayRoots = { document: resumeRoot, projects: projectsRoot };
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
  getState: store.getState,
  eventsSent: (count) => store.dispatch({ type: 'events/sent', count }),
  runTool: (call) => runAction(call.name, call.arguments, { source: 'llm' }),
  runFallback: ({ action, args }) => runAction(action, args, { source: 'fallback' }),
  describeLink: (target) => (content ? linkName(content, target) : target),
  openLink: (target) => runAction('open_link', { target }, { source: 'click' }),
  notify: notice.show,
  onSend: sheet.expand,
});

input.addEventListener('focus', sheet.expand);

const suggestions = createSuggestions({
  list: byId('suggestions'),
  onPick: ({ text, fallback }) => chat.ask(text, fallback),
});
suggestions.show(suggestionsFor(store.getState()));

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
  settle: (kind) => afterTransition(overlayRoots[kind]),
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

createSlashMenu({
  input,
  form: /** @type {HTMLFormElement} */ (byId('chat-form')),
  menu: byId('slash-menu'),
  list: byId('slash-list'),
  empty: byId('slash-empty'),
  hint: byId('slash-hint'),
  async run(command) {
    const result = await runAction(command.action, command.args, { source: 'slash' });
    if (result.ok) chat.offerLinkIfBlocked(command.args.target, result);
    // A call that doesn't start explains itself in startCall().
    else if (command.action !== 'start_voice') {
      notice.show(`Couldn’t run /${command.name} just now. Please try again in a moment.`, 6000);
    }
  },
});

/**
 * Keeps `?view=` and `&project=` in step with the desk, so the address can be shared.
 * @param {import('./store.js').UiState} state
 */
function syncViewParams(state) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(viewParams(state))) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}

const mobile = window.matchMedia(SHEET_QUERY);
function syncOverlayModality() {
  syncModality({
    fullScreen: mobile.matches,
    overlayOpen: store.getState().overlay.kind !== 'none',
    panel,
    overlays: Object.values(overlayRoots),
  });
}
mobile.addEventListener('change', syncOverlayModality);
syncOverlayModality();

store.subscribe((state, previous) => {
  if (state.mode !== previous.mode) {
    const inCall = state.mode === 'voice';
    panel.dataset.mode = state.mode;
    talkBtn.setAttribute('aria-disabled', String(inCall));
    micBtn.setAttribute('aria-disabled', String(inCall));
  }
  if (state.overlay !== previous.overlay) {
    deskEl.dataset.overlay = state.overlay.kind;
    suggestions.show(suggestionsFor(state));
    syncOverlayModality();
  }
  if (state.overlay !== previous.overlay || state.focusedProject !== previous.focusedProject) syncViewParams(state);
});

function startVoice() {
  if (store.getState().mode === 'voice') return;
  runAction('start_voice', {}, { source: 'click' });
}

talkBtn.addEventListener('click', startVoice);
micBtn.addEventListener('click', startVoice);
byId('end-call-btn').addEventListener('click', () => runAction('end_voice', {}, { source: 'click' }));

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || store.getState().overlay.kind === 'none') return;
  e.preventDefault();
  runAction('close_overlay', {}, { source: 'click' });
});

// 'same-origin' is fetch()'s default; it is spelled out to stay in step with the preload's crossorigin="anonymous".
fetch('/content/portfolio.json', { credentials: 'same-origin' })
  .then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  })
  .then(async (data) => {
    content = data;
    createResumeOverlay({ root: resumeRoot, content: data, store, runAction });
    createProjectsOverlay({ root: projectsRoot, content: data, store, runAction });
    for (const [name, args] of deepLinkCalls(new URLSearchParams(location.search))) {
      if ((await runAction(name, args, { source: 'deeplink' })).ok) break;
    }
  })
  // Chat and voice don't need the content file; only the overlays wait for it.
  .catch((error) => console.error('Content file failed to load:', error));
