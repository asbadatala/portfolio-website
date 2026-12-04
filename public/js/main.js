import { chipText, createActions, linkName } from './actions.js';
import { createChat, fallbackToRun, runTurn } from './chat.js';
import { createDesk } from './desk.js';
import { createNotice } from './notice.js';
import { syncModality } from './overlays/modality.js';
import { createProjectsOverlay } from './overlays/projects.js';
import { createResumeOverlay } from './overlays/resume.js';
import { afterTransition } from './overlays/settle.js';
import { createSheet, SHEET_QUERY } from './sheet.js';
import { createSlashMenu } from './slash.js';
import { createStore, reducer } from './store.js';
import { createQuoteSuggestions, createSuggestions, suggestionsFor } from './suggestions.js';
import { deepLinkCalls, viewParams } from './views.js';
import {
  SPOKEN_FALLBACK,
  VOICE_HELLO,
  createDelayedGreeting,
  createVoice,
  formatCallTime,
} from './voice.js';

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
  getPortfolio: () => content,
});

input.addEventListener('focus', sheet.expand);

const suggestions = createSuggestions({
  list: byId('suggestions'),
  onPick: ({ text, fallback }) => chat.ask(text, fallback),
});
suggestions.show(suggestionsFor(store.getState()));

const voiceStatus = byId('voice-status');
/** @type {ReturnType<typeof setInterval> | undefined} */
let callTimer;

function startCallTimer() {
  const startedAt = Date.now();
  const tick = () => {
    voiceStatus.textContent = `Voice call · ${formatCallTime(Date.now() - startedAt)}`;
  };
  tick();
  clearInterval(callTimer);
  callTimer = setInterval(tick, 1000);
}

function stopCallTimer() {
  clearInterval(callTimer);
  callTimer = undefined;
  voiceStatus.textContent = 'Voice call · 00:00';
}

/**
 * Filled in once the registry exists. The voice engine calls it for every finished utterance.
 * @type {(
 *   transcript: string,
 *   speaker: {push: (text: string) => void},
 *   signal: AbortSignal,
 * ) => Promise<{failed: boolean, acted: boolean}>}
 */
let handleUtterance = async () => ({ failed: false, acted: false });

const SPOKEN_RATE_LIMIT = 'You’re sending messages a little fast. Give it a moment, then ask me again.';
const voiceGreeting = createDelayedGreeting();
let voiceGreetingShown = false;
let callGeneration = 0;

const voice = createVoice({
  waveform: byId('voice-waveform'),
  muteBtn: /** @type {HTMLButtonElement} */ (byId('mute-btn')),
  onInterim: (text) => chat.showInterim(text),
  onUtterance: (transcript, speaker, signal) => handleUtterance(transcript, speaker, signal),
  notify: notice.show,
  hideNotice: notice.hide,
  onRateLimit: (limited) => {
    rateLimitBadge.hidden = !limited;
  },
  onHangUp: (reason) => {
    const greetingPending = voiceGreeting.cancelPending();
    voiceGreeting.bump();
    stopCallTimer();
    chat.showInterim('');
    chat.endSpoken();
    if (store.getState().mode === 'voice') {
      if (greetingPending || !voiceGreetingShown) chat.removeLastVoiceDividerIfOn();
      else chat.addDivider('off');
    }
    voiceGreetingShown = false;
    store.dispatch({ type: 'mode/set', mode: 'text' });
    if (reason) notice.show(reason, 6000);
    desk.callEnded();
    input.focus();
  },
});

/** @returns {Promise<boolean>} whether the call started */
async function startCall() {
  if (voice.inCall) return true;
  const generation = ++callGeneration;
  voiceGreetingShown = false;
  voiceGreeting.bump();
  store.dispatch({ type: 'mode/set', mode: 'voice' });
  desk.callStarted();
  sheet.expand();
  try {
    await voice.start();
    if (!voice.inCall || generation !== callGeneration) return false;
    chat.addDivider('on');
    startCallTimer();
    voiceGreeting.arm(generation, () => {
      if (!voice.inCall || generation !== callGeneration) return;
      voiceGreetingShown = true;
      chat.appendSpoken(VOICE_HELLO);
      chat.endSpoken();
      void voice.say(VOICE_HELLO);
    });
    byId('mute-btn').focus();
    return true;
  } catch (error) {
    voiceGreeting.bump();
    voiceGreetingShown = false;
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

handleUtterance = async (transcript, speaker, signal) => {
  chat.showInterim('');
  chat.addMessage(transcript, true);
  let failed = false;
  let acted = false;
  /** @param {string} line */
  const speakLine = (line) => {
    chat.endSpoken();
    chat.appendSpoken(line);
    speaker.push(`${line} `);
  };
  try {
    const outcome = await runTurn({
      message: transcript,
      sessionId: getSessionId(),
      post: (body) =>
        fetch('/api/voice/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        }),
      getState: store.getState,
      eventsSent: (count) => store.dispatch({ type: 'events/sent', count }),
      runTool: async (call) => {
        chat.endSpoken();
        if (call.name === 'end_voice') voice.deferHangup();
        const result = await runAction(call.name, call.arguments, { source: 'llm' });
        if (result.ok) acted = true;
        chat.offerLinkIfBlocked(call.arguments.target, result);
        return result;
      },
      onContent(text) {
        speaker.push(text);
        chat.appendSpoken(text);
      },
      onToolResult() {},
      onChunk() {},
      onRound() {},
    });
    if (signal.aborted) return { failed: false, acted };
    if (outcome.kind === 'http' && outcome.status === 429) {
      failed = true;
      notice.show('Too many voice requests — please wait a moment', 6000);
      speakLine(SPOKEN_RATE_LIMIT);
    } else if (outcome.kind !== 'done') {
      failed = true;
      speakLine(SPOKEN_FALLBACK);
    }
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) return { failed: false, acted };
    failed = true;
    speakLine(SPOKEN_FALLBACK);
  }
  chat.endSpoken();
  return { failed, acted };
};

const say = createQuoteSuggestions({
  list: byId('say-chips'),
  onPick: async (suggestion) => {
    const turn = await voice.respondTo(suggestion.text);
    if (turn.busy) return;
    const fallback = fallbackToRun(suggestion.fallback, { failed: Boolean(turn.failed), acted: Boolean(turn.acted) });
    if (!fallback) return;
    const result = await runAction(fallback.action, fallback.args, { source: 'fallback' });
    chat.offerLinkIfBlocked(fallback.args.target, result);
  },
});
say.show(suggestionsFor(store.getState()));

const slash = createSlashMenu({
  input,
  form: /** @type {HTMLFormElement} */ (byId('chat-form')),
  menu: byId('slash-menu'),
  list: byId('slash-list'),
  empty: byId('slash-empty'),
  hint: byId('slash-hint'),
  commandButton: /** @type {HTMLButtonElement} */ (byId('all-commands')),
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
    const next = suggestionsFor(state);
    suggestions.show(next);
    say.show(next);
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
byId('type-instead').addEventListener('click', () => runAction('end_voice', {}, { source: 'click' }));
byId('all-commands').addEventListener('click', () => slash.openAll());

// The desk nav runs the same registry actions as /resume, /work and the link
// commands, so the next chat request reports each click as a quiet event, and
// shows the same tool-step chip in the chat.
const NAV_ARG_KEYS = /** @type {Record<string, string>} */ ({ open_document: 'id', show_projects: 'layout' });
/** @type {HTMLElement} */ (byId('desk-nav')).addEventListener('click', (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target.closest('a[data-target]'));
  /** @type {string | undefined} */
  let action;
  /** @type {Record<string, string>} */
  let args;
  if (link) {
    // Modified clicks keep the browser's own behaviour (new window, background tab).
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    action = 'open_link';
    args = { target: link.dataset.target ?? '' };
  } else {
    const button = /** @type {HTMLButtonElement | null} */ (target.closest('button[data-nav-action]'));
    action = button?.dataset.navAction;
    if (!button || !action) return;
    args = { [NAV_ARG_KEYS[action]]: button.dataset.navArg ?? '' };
  }
  const name = action;
  runAction(name, args, { source: 'click' }).then((result) => {
    if (result.ok) chat.addToolStep(chipText(name, args, result.latencyMs));
  });
});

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
