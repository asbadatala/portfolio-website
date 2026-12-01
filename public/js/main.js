import { createChat } from './chat.js';
import { createDesk } from './desk.js';
import { createNotice } from './notice.js';
import { createSheet } from './sheet.js';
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

const desk = createDesk(byId('desk'));
const notice = createNotice(byId('notice'));
const sheet = createSheet({
  panel,
  grip: /** @type {HTMLButtonElement} */ (byId('sheet-grip')),
  composer: byId('composer'),
});

createChat({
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

/** @param {boolean} inCall */
function setCallUi(inCall) {
  panel.dataset.mode = inCall ? 'voice' : 'text';
  talkBtn.setAttribute('aria-disabled', String(inCall));
  micBtn.setAttribute('aria-disabled', String(inCall));
}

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
    setCallUi(false);
    if (reason) notice.show(reason, 6000);
    desk.callEnded();
  },
});

async function startCall() {
  if (voice.inCall) return;
  setCallUi(true);
  desk.callStarted();
  try {
    await voice.start();
  } catch (error) {
    setCallUi(false);
    desk.reset();
    const userFacing = /** @type {{userFacing?: boolean}} */ (error).userFacing;
    notice.show(
      userFacing && error instanceof Error ? error.message : "Couldn't start the call. Please try again in a moment.",
      7000,
    );
  }
}

talkBtn.addEventListener('click', startCall);
micBtn.addEventListener('click', startCall);
byId('end-call-btn').addEventListener('click', () => voice.hangUp());
