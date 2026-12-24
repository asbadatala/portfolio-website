import { blogSlugs, createActions, createUiClick, linkName } from './actions.js';
import { loadPost } from './blog-extract.js';
import { createChat, fallbackToRun, isLongWait, runTurn, uiStateForServer } from './chat.js';
import { createDeskLoop } from './desk.js';
import { createDeskHistory } from './desk-history.js';
import { createNotice } from './notice.js';
import { createProjectsOverlay } from './overlays/projects.js';
import { createReader } from './overlays/reader.js';
import { createVideoLightbox } from './overlays/video-lightbox.js';
import { createRealtimeVoice } from './realtime.js';
import { createResumeOverlay } from './overlays/resume.js';
import { afterTransition } from './overlays/settle.js';
import { createNameFlight } from './name-flight.js';
import { createSheet, SHEET_QUERY } from './sheet.js';
import { createSlashMenu } from './slash.js';
import { createStore, reducer } from './store.js';
import { createQuoteSuggestions, createSuggestions, suggestionsFor } from './suggestions.js';
import { deepLinkCalls } from './views.js';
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
const rateLimitBadge = byId('rate-limit-badge');

const store = createStore(reducer);
/** @type {import('./actions.js').Content | null} */
let content = null;

const deskEl = byId('desk');
const resumeRoot = byId('resume-overlay');
const projectsRoot = byId('projects-overlay');
const readerRoot = byId('reader-overlay');
const overlayRoots = { document: resumeRoot, projects: projectsRoot, post: readerRoot };
const notice = createNotice(byId('notice'), { onDismiss: () => focusInput() });
const sheet = createSheet({
  panel,
  grip: /** @type {HTMLButtonElement} */ (byId('sheet-grip')),
  composer: byId('composer'),
});

/** Returns the cursor to the message box, except on a phone with a page open, where focus would raise the chat over it. */
function focusInput() {
  if (window.matchMedia(SHEET_QUERY).matches && store.getState().overlay.kind !== 'none') return;
  input.focus();
}

const videoLightbox = createVideoLightbox({ root: byId('video-lightbox') });

// Everything takes its starting place without a transition; from here on, changes animate.
void getComputedStyle(resumeRoot).opacity;
document.documentElement.toggleAttribute('data-ready', true);

const historyDesk = createDeskHistory({
  apply(landed) {
    if (landed.desk === 'document') {
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'document', id: 'resume' } });
    } else if (landed.desk === 'post' && landed.id) {
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'post', id: landed.id } });
    } else if (landed.desk === 'grid') {
      store.dispatch({ type: 'overlay/open', overlay: { kind: 'projects', layout: 'grid' } });
      if (landed.project) store.dispatch({ type: 'project/focus', id: landed.project });
    } else {
      store.dispatch({ type: 'overlay/close' });
    }
  },
});
const landed = historyDesk.seed(location.href);

/** @type {ReturnType<typeof createUiClick>} */
let runUiClick;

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
  recordLinkClick: (target) => {
    store.dispatch({
      type: 'events/push',
      event: { source: 'click', action: 'open_link', args: { target } },
    });
  },
  openPage: (action, args) => void runUiClick(action, args),
  onSend: () => {
    notice.hide();
    sheet.expand();
  },
  focusInput,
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
    voiceStatus.textContent = formatCallTime(Date.now() - startedAt);
  };
  tick();
  clearInterval(callTimer);
  callTimer = setInterval(tick, 1000);
}

function stopCallTimer() {
  clearInterval(callTimer);
  callTimer = undefined;
  voiceStatus.textContent = '';
}

/**
 * Filled in once the registry exists. The voice engine calls it for every finished utterance.
 * @type {(
 *   transcript: string,
 *   speaker: {push: (text: string) => void, release: () => void},
 *   signal: AbortSignal,
 * ) => Promise<{failed: boolean, acted: boolean}>}
 */
let handleUtterance = async () => ({ failed: false, acted: false });

/** @param {number | undefined} wait  Seconds */
const spokenRateLimit = (wait) =>
  `That’s a lot of questions at once. Give me ${wait ? `${wait} seconds` : 'a moment'}, then ask me again.`;
const SPOKEN_DAILY_LIMIT = 'That’s all I can say out loud today, but you can keep chatting by typing.';
const voiceGreeting = createDelayedGreeting();
let voiceGreetingShown = false;
let callGeneration = 0;

// The call bar says in words what its waveform shows. The waveform is active once the call has
// connected; until then the bar covers the wait, the browser's own microphone popup included.
const callBar = byId('call-bar');
const waveform = byId('voice-waveform');
const callLabel = byId('call-label');
const endCallBtn = byId('end-call-btn');
new MutationObserver(() => {
  const { classList } = waveform;
  const connected = classList.contains('active');
  callBar.toggleAttribute('data-connected', connected);
  endCallBtn.textContent = connected ? 'End' : 'Cancel';
  endCallBtn.setAttribute('aria-label', connected ? 'End call' : 'Cancel call');
  callLabel.textContent = !connected
    ? 'Connecting'
    : classList.contains('reconnecting')
      ? 'Reconnecting'
    : classList.contains('muted')
      ? 'You’re muted'
      : classList.contains('processing')
        ? 'Thinking'
        : classList.contains('speaking')
          ? 'Speaking'
          : 'Listening';
}).observe(waveform, { attributes: true, attributeFilter: ['class'] });

/** The call is over, whichever engine ran it. @param {string} [reason] */
function onHangUp(reason) {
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
  if (reason) notice.show(reason);
  focusInput();
}

const muteBtn = /** @type {HTMLButtonElement} */ (byId('mute-btn'));

/** Speech-to-text, the chat model, then text-to-speech. */
const cascade = createVoice({
  waveform,
  muteBtn,
  onInterim: (text) => chat.showInterim(text),
  onUtterance: (transcript, speaker, signal) => handleUtterance(transcript, speaker, signal),
  notify: notice.show,
  hideNotice: notice.hide,
  onRateLimit: (limited) => {
    rateLimitBadge.hidden = !limited;
  },
  onHangUp,
});

/** The screen, and the clicks the model hasn't heard about, as the voice routes take them. */
function deskForServer() {
  const state = store.getState();
  return { session_id: getSessionId(), ui_state: uiStateForServer(state), events: state.pendingEvents };
}

/**
 * Posts to a realtime route with the desk state, and marks the events it carried as sent.
 * @param {string} path
 * @param {object} body
 */
async function postDesk(path, body) {
  const desk = deskForServer();
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...desk, ...body }),
    // The last sync of a call can outlive the page.
    keepalive: path.endsWith('/sync'),
  });
  if (response.ok) store.dispatch({ type: 'events/sent', count: desk.events.length });
  return response;
}

/** Speech to speech: one model hears, thinks and talks. */
const realtime = createRealtimeVoice({
  waveform,
  muteBtn,
  connect: (sdp) => postDesk('/api/voice/realtime', { sdp }),
  sync: (turns) => postDesk('/api/voice/realtime/sync', { turns }),
  runTool: async (call) => {
    const result = await runAction(call.name, call.arguments, { source: 'llm' });
    chat.offerLinkIfBlocked(call.arguments.target, result);
    return result;
  },
  openVisitorTurn() {
    chat.beginLinkOfferTurn();
    chat.endSpoken();
    return chat.addPendingVisitor();
  },
  onAgentText: (text) => chat.appendSpoken(text),
  onAgentEnd: () => chat.endSpoken(),
  onHangUp,
});

// The server picks the engine (VOICE_ENGINE). Until it answers, or if it can't, calls use the cascade.
/** @type {typeof cascade | typeof realtime} */
let voice = cascade;
/** @type {typeof cascade | typeof realtime} */
let preferredVoice = cascade;
fetch('/api/voice/config')
  .then((response) => (response.ok ? response.json() : null))
  .then((config) => {
    if (config?.engine === 'realtime') preferredVoice = realtime;
  })
  .catch(() => {});

/** Connects the call, on the cascade when realtime can't take it: at capacity, over its daily cap, or down. */
async function connectVoice() {
  voice = preferredVoice;
  if (voice === cascade) return cascade.start();
  cascade.prime();
  try {
    await realtime.start();
  } catch (error) {
    // The cascade needs the same microphone.
    if (/** @type {{userFacing?: boolean}} */ (error).userFacing) throw error;
    voice = cascade;
    await cascade.start();
  }
}

/** @returns {Promise<boolean>} whether the call started */
async function startCall() {
  if (voice.inCall) return true;
  const generation = ++callGeneration;
  notice.hide();
  voiceGreetingShown = false;
  voiceGreeting.bump();
  store.dispatch({ type: 'mode/set', mode: 'voice' });
  sheet.expand();
  try {
    await connectVoice();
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
    const userFacing = /** @type {{userFacing?: boolean}} */ (error).userFacing;
    notice.show(
      userFacing && error instanceof Error ? error.message : "Couldn't start the call. Please try again in a moment.",
    );
    return false;
  }
}

/** @type {import('./actions.js').ActionEnv} */
const actionEnv = {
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
  preparePost: (href) => loadPost(href).then(() => {}),
};
const actions = createActions(actionEnv);
/** @type {typeof actions.runAction} */
const runAction = async (name, args, options) => {
  const result = await actions.runAction(name, args, options);
  // Asked for what is already open behind the phone's chat: move the chat out of its way.
  if (result.ok && result.status === 'already_open') sheet.collapse();
  return result;
};
runUiClick = createUiClick({ runAction });

handleUtterance = async (transcript, speaker, signal) => {
  chat.beginLinkOfferTurn();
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
        // "I'll open it" is heard as the page opens, not after the follow-up reply.
        speaker.release();
        if (call.name === 'end_voice') cascade.deferHangup();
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
      if (isLongWait(outcome.retryAfter)) {
        speakLine(SPOKEN_DAILY_LIMIT);
        cascade.deferHangup();
        cascade.hangUp('Voice mode has reached its limit for today. You can keep chatting by typing.');
      } else speakLine(spokenRateLimit(outcome.retryAfter));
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
  blogIds: () => blogSlugs(content),
  async run(command) {
    if (command.action === 'list_posts') {
      const posts = (content?.projects ?? []).filter((project) => blogSlugs(content).includes(project.id));
      chat.addMessage(
        posts.length
          ? `Blog posts: ${posts.map((project) => `${project.title} (/blog ${project.id})`).join(', ')}.`
          : 'No blog posts on the website just now.',
        false,
      );
      return;
    }
    const result = await runAction(command.action, command.args, { source: 'slash' });
    if (result.ok) {
      chat.offerLinkIfBlocked(command.args.target, result);
      if (command.action === 'open_post' && result.status === 'opened') await saySubtitle(String(command.args.slug ?? ''));
    }
    // A call that doesn't start explains itself in startCall().
    else if (command.action !== 'start_voice') {
      notice.show(`Couldn’t run /${command.name} just now. Please try again in a moment.`, 6000);
    }
  },
});

/** The canned intro is the post's subtitle. Slash opens only; UI clicks stay note + chip. @param {string} id */
async function saySubtitle(id) {
  const project = content?.projects.find((item) => item.id === id);
  if (!project?.links.blog) return;
  const post = await loadPost(project.links.blog).catch(() => null);
  if (post?.subtitle) chat.addMessage(post.subtitle, false);
}

const mobile = window.matchMedia(SHEET_QUERY);
function syncPlaceholder() {
  // A phone has room for the short version only, and "/" is a keyboard shortcut.
  input.placeholder = mobile.matches ? 'Ask anything' : 'Ask anything, or type / for commands';
}
mobile.addEventListener('change', syncPlaceholder);
syncPlaceholder();

const navResume = /** @type {HTMLElement} */ (deskEl.querySelector('[data-nav-action="open_document"]'));
const navProjects = /** @type {HTMLElement} */ (deskEl.querySelector('[data-nav-action="show_projects"]'));

/** Highlights the open section's tab. A blog post belongs to its project, so it counts as Projects. */
function syncNav() {
  const { kind } = store.getState().overlay;
  for (const [tab, current] of /** @type {const} */ ([
    [navResume, kind === 'document'],
    [navProjects, kind === 'projects' || kind === 'post'],
  ])) {
    if (current) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

const flyName = createNameFlight({
  name: /** @type {HTMLElement} */ (deskEl.querySelector('.desk-name')),
  nav: byId('desk-nav'),
  wide: window.matchMedia('(min-width: 1024px)'),
  reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)'),
});

store.subscribe((state, previous) => {
  if (
    state.overlay !== previous.overlay ||
    state.focusedProject !== previous.focusedProject ||
    state.pendingEvents.length > previous.pendingEvents.length
  ) {
    realtime.deskChanged();
  }
  if (state.mode !== previous.mode) {
    const inCall = state.mode === 'voice';
    panel.dataset.mode = state.mode;
    talkBtn.setAttribute('aria-disabled', String(inCall));
  }
  if (state.overlay !== previous.overlay) {
    const toNav = state.overlay.kind !== 'none';
    const setOverlay = () => {
      deskEl.dataset.overlay = state.overlay.kind;
    };
    // The name moves only between the desk and a page, not from page to page.
    if (toNav !== (previous.overlay.kind !== 'none')) flyName(toNav, setOverlay);
    else setOverlay();
    syncNav();
    const next = suggestionsFor(state);
    suggestions.show(next);
    say.show(next);
  }
  if (state.overlay !== previous.overlay || state.focusedProject !== previous.focusedProject) {
    historyDesk.follow(state, previous);
    // On a phone the open chat covers the desk, so it steps aside for what was just opened or pointed out.
    const opened = state.overlay !== previous.overlay && state.overlay.kind !== 'none';
    if (opened || (state.focusedProject && state.focusedProject !== previous.focusedProject)) sheet.collapse();
  }
});

createDeskLoop({ video: /** @type {HTMLVideoElement} */ (byId('desk-loop')), store });

function startVoice() {
  if (store.getState().mode === 'voice') return;
  runUiClick('start_voice', {});
}

talkBtn.addEventListener('click', startVoice);
endCallBtn.addEventListener('click', (e) => {
  // Cancel appears where the voice button was, so a double-click there would start and drop a call.
  if (e.detail > 1) return;
  runUiClick('end_voice', {});
});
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
    // Home closes whatever is open; on the bare desk it has nothing to do.
    if (action === 'close_overlay' && store.getState().overlay.kind === 'none') return;
    args = action in NAV_ARG_KEYS ? { [NAV_ARG_KEYS[action]]: button.dataset.navArg ?? '' } : {};
  }
  runUiClick(action, args);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (videoLightbox.close()) {
    e.preventDefault();
    return;
  }
  const kind = store.getState().overlay.kind;
  if (kind === 'none') return;
  e.preventDefault();
  runUiClick(kind === 'post' ? 'close_post' : 'close_overlay', {});
});

// 'same-origin' is fetch()'s default; it is spelled out to stay in step with the preload's crossorigin="anonymous".
fetch('/content/portfolio.json', { credentials: 'same-origin' })
  .then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  })
  .then(async (data) => {
    content = data;
    createResumeOverlay({ root: resumeRoot, content: data, store, runUiClick });
    createProjectsOverlay({
      root: projectsRoot,
      content: data,
      store,
      runUiClick,
      onVideo: (id, href, trigger) => {
        const project = data.projects.find(
          (/** @type {{id: string, title?: string, demo?: {poster?: string}}} */ item) => item.id === id,
        );
        const name = project?.title ?? 'Project';
        videoLightbox.open(
          {
            kind: 'video',
            src: href,
            poster: project?.demo?.poster,
            label: `${name} demo`,
          },
          trigger,
        );
      },
      onEmbed: (id, href, trigger) => {
        const project = data.projects.find(
          (/** @type {{id: string, title?: string}} */ item) => item.id === id,
        );
        const name = project?.title ?? 'Project';
        videoLightbox.open(
          {
            kind: 'embed',
            src: href,
            label: `${name} LinkedIn post`,
          },
          trigger,
        );
      },
    });
    createReader({
      root: readerRoot,
      store,
      content: data,
      onOpen: (title) => chat.announce(`Opened blog post: ${title}`),
    });
    if (landed.desk === 'post' && !blogSlugs(data).includes(landed.id ?? '')) {
      await historyDesk.backOne();
      return;
    }
    await historyDesk.hold(async () => {
      if (landed.desk === 'post' && landed.id) {
        await runAction('open_post', { slug: landed.id }, { source: 'deeplink' });
        return;
      }
      if (landed.desk === 'grid') {
        await runAction('show_projects', { layout: 'grid' }, { source: 'deeplink' });
        if (landed.project) await runAction('focus_project', { id: landed.project }, { source: 'deeplink' });
        return;
      }
      for (const [name, args] of deepLinkCalls(new URLSearchParams(location.search))) {
        if ((await runAction(name, args, { source: 'deeplink' })).ok) break;
      }
    });
  })
  // Chat and voice don't need the content file; only the overlays wait for it.
  .catch((error) => console.error('Content file failed to load:', error));
