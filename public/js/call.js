// What both voice engines share: the microphone, and the limits that end a call on their own.

/** Thrown inside a call that was hung up before it connected; it never reaches the visitor. */
export class CallCancelled extends Error {}

/** Every open call costs money by the minute, so calls must end on their own. */
const MAX_CALL_MS = 15 * 60 * 1000;
const IDLE_HANGUP_MS = 2 * 60 * 1000;
const HIDDEN_HANGUP_MS = 30 * 1000;

/** @typedef {Error & {userFacing?: boolean}} VoiceError */

/**
 * Errors whose message is safe to show the visitor as-is.
 * @param {string} message
 * @returns {VoiceError}
 */
export function userError(message) {
  /** @type {VoiceError} */
  const err = new Error(message);
  err.userFacing = true;
  return err;
}

/** @returns {typeof AudioContext} */
export function audioContextClass() {
  return window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
}

export const CALL_DROPPED = 'The voice connection dropped. You can call again or keep typing.';

export const MIC_FAILED =
  "Couldn't access your microphone. Please check your browser's microphone settings and try again.";

/** @type {Record<string, string>} */
const MIC_ERRORS = {
  NotAllowedError: 'Microphone permission denied. Please allow microphone access in your browser settings and try again.',
  NotFoundError: 'No microphone found. Please connect a microphone and try again.',
  NotReadableError:
    'Microphone is already in use by another application. Please close other apps using the microphone.',
  OverconstrainedError: 'Microphone does not support the required settings. Please try a different microphone.',
};
MIC_ERRORS.PermissionDeniedError = MIC_ERRORS.NotAllowedError;
MIC_ERRORS.DevicesNotFoundError = MIC_ERRORS.NotFoundError;
MIC_ERRORS.TrackStartError = MIC_ERRORS.NotReadableError;

/**
 * Opens the microphone. A call cancelled while the browser's permission popup is up must not
 * leave the mic on once the visitor answers it.
 * @param {() => void} assertCurrent  Throws CallCancelled once the call is over
 * @returns {Promise<MediaStream>}
 */
export async function openMicrophone(assertCurrent) {
  // Chrome treats "localhost" as secure but not "127.0.0.1".
  if (!window.isSecureContext) {
    if (window.location.hostname === '127.0.0.1') {
      throw userError('Microphone requires a secure context. Please access this site via http://localhost:3001 instead of http://127.0.0.1:3001');
    }
    throw userError('Voice calls need a secure (HTTPS) connection.');
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw userError("Your browser doesn't support voice calls. Please try a recent version of Chrome, Safari, Firefox, or Edge.");
  }
  if (navigator.permissions && navigator.permissions.query) {
    /** @type {PermissionStatus | null} */
    let permission = null;
    try {
      permission = await navigator.permissions.query({ name: /** @type {PermissionName} */ ('microphone') });
    } catch {
      // Some browsers can't query the microphone permission.
    }
    if (permission?.state === 'denied') {
      throw userError("Microphone access was blocked. Please click the lock/site-settings icon in your browser's address bar, allow microphone access, then refresh the page.");
    }
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    console.error('Error opening the microphone:', error);
    throw userError(MIC_ERRORS[error instanceof Error ? error.name : ''] ?? MIC_FAILED);
  }
  try {
    assertCurrent();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }
  return stream;
}

/**
 * Ends a call after fifteen minutes, two minutes of silence, or half a minute in a background tab.
 * @param {{isBusy: () => boolean, onEnd: (reason: string) => void}} options
 */
export function createWatchdogs({ isBusy, onEnd }) {
  let running = false;
  let lastActivityAt = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let limitTimer;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let idleTimer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let hiddenTimer;

  function touch() {
    lastActivityAt = Date.now();
  }

  function onVisibilityChange() {
    if (!running) return;
    clearTimeout(hiddenTimer);
    if (document.hidden) {
      hiddenTimer = setTimeout(() => onEnd('Call ended because the tab was in the background.'), HIDDEN_HANGUP_MS);
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange);

  function stop() {
    running = false;
    clearTimeout(limitTimer);
    clearInterval(idleTimer);
    clearTimeout(hiddenTimer);
  }

  return {
    touch,
    stop,
    start() {
      stop();
      running = true;
      touch();
      limitTimer = setTimeout(() => onEnd('Call ended: calls are limited to 15 minutes.'), MAX_CALL_MS);
      idleTimer = setInterval(() => {
        if (isBusy()) touch();
        else if (Date.now() - lastActivityAt > IDLE_HANGUP_MS) onEnd('Call ended after two minutes of silence.');
      }, 5000);
      onVisibilityChange();
    },
  };
}
