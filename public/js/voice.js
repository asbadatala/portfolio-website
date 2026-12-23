// Real-time voice: Deepgram Flux speech-to-text and Aura text-to-speech over
// browser WebSockets. The reply comes from /api/voice/chat as SSE; this module
// speaks the `content` events and leaves the tool calls to its onUtterance callback.

/** The first line of a call, spoken and shown. The brief's wording, unchanged. */
export const VOICE_HELLO =
  'You’re on voice now. Ask me anything — I can still open things on the desk while we talk.';

export const VOICE_GREETING_DELAY_MS = 1000;

/**
 * Arms a one-shot greeting after the pickup animation; cancel or bump invalidates the wait.
 * @param {{
 *   delayMs?: number,
 *   schedule?: (handler: () => void, timeout: number) => ReturnType<typeof setTimeout>,
 *   clear?: typeof clearTimeout,
 * }} [options]
 */
export function createDelayedGreeting({ delayMs = VOICE_GREETING_DELAY_MS, schedule = setTimeout, clear = clearTimeout } = {}) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let generation = 0;
  return {
    /** @param {number} gen @param {() => void} run */
    arm(gen, run) {
      this.cancel();
      generation = gen;
      timer = schedule(() => {
        timer = null;
        if (generation !== gen) return;
        run();
      }, delayMs);
    },
    cancel() {
      if (timer !== null) clear(timer);
      timer = null;
    },
    /** @returns {boolean} whether a greeting was scheduled but had not fired */
    cancelPending() {
      const pending = timer !== null;
      this.cancel();
      return pending;
    },
    bump() {
      generation += 1;
      this.cancel();
    },
  };
}

/**
 * Spoken when a voice turn fails. The same sentence /api/voice/chat streams as its
 * error event, so text-to-speech never reads a bracketed error token.
 */
export const SPOKEN_FALLBACK = 'Sorry, I lost my train of thought there. Could you ask me that again?';

/** @param {number} ms Elapsed call time */
export function formatCallTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Every open call streams to Deepgram and mints a new key every ~50s, so calls must end on their own. */
/** Thrown inside a call that was hung up before it connected; it never reaches the visitor. */
class CallCancelled extends Error {}

const MAX_CALL_MS = 5 * 60 * 1000;
const IDLE_HANGUP_MS = 60 * 1000;
const HIDDEN_HANGUP_MS = 30 * 1000;

const TTS_MIN_CONNECT_INTERVAL = 2000;
const MAX_CONCURRENT_TTS = 1;
const SENTENCE_ENDS = ['. ', '! ', '? ', '.\n', '!\n', '?\n'];

/**
 * Splits complete sentences off the front of streamed text.
 * @param {string} buffer
 * @returns {{sentences: string[], rest: string}}
 */
export function takeSentences(buffer) {
  const sentences = [];
  let rest = buffer;
  while (true) {
    let endIdx = -1;
    for (const punct of SENTENCE_ENDS) {
      const idx = rest.indexOf(punct);
      if (idx !== -1 && (endIdx === -1 || idx < endIdx)) endIdx = idx + punct.length;
    }
    if (endIdx === -1) break;
    sentences.push(rest.slice(0, endIdx));
    rest = rest.slice(endIdx);
  }
  return { sentences, rest };
}

/**
 * Float samples in [-1, 1] to Linear16 PCM.
 * @param {Float32Array} float32Array
 */
export function float32ToInt16(float32Array) {
  const int16Array = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    int16Array[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16Array;
}

/**
 * Linear16 PCM bytes to float samples in [-1, 1).
 * @param {Uint8Array} pcmData
 */
export function int16BytesToFloat32(pcmData) {
  // Int16Array views need an even byte offset.
  const bytes = pcmData.byteOffset % 2 ? pcmData.slice() : pcmData;
  const int16Array = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const float32Array = new Float32Array(int16Array.length);
  for (let i = 0; i < int16Array.length; i++) float32Array[i] = int16Array[i] / 32768.0;
  return float32Array;
}

/**
 * Nearest-sample downsampling.
 * @param {Float32Array} samples
 * @param {number} sourceSampleRate
 * @param {number} targetSampleRate
 */
export function downsample(samples, sourceSampleRate, targetSampleRate) {
  if (sourceSampleRate === targetSampleRate) return samples;
  const ratio = sourceSampleRate / targetSampleRate;
  const newLength = Math.round(samples.length / ratio);
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) result[i] = samples[Math.min(samples.length - 1, Math.round(i * ratio))];
  return result;
}

/** @typedef {Error & {userFacing?: boolean}} VoiceError */

/**
 * Errors whose message is safe to show the visitor as-is.
 * @param {string} message
 * @returns {VoiceError}
 */
function userError(message) {
  /** @type {VoiceError} */
  const err = new Error(message);
  err.userFacing = true;
  return err;
}

/** @returns {typeof AudioContext} */
function audioContextClass() {
  return window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
}

/**
 * @typedef {object} VoiceOptions
 * @property {HTMLElement} waveform  Element that carries the idle/speaking/user-talking/processing/muted classes
 * @property {HTMLButtonElement} muteBtn
 * @property {(text: string) => void} onInterim  The caller's words so far this turn; '' clears them
 * @property {(transcript: string, speaker: VoiceSpeaker, signal: AbortSignal) => Promise<UtteranceResult | void>} onUtterance
 *   The finished transcript. Speaks through `speaker` and runs tool calls; resolves when the reply is ready to flush.
 * @property {(message: string, durationMs?: number) => void} notify
 * @property {() => void} hideNotice
 * @property {(limited: boolean) => void} onRateLimit
 * @property {(reason?: string) => void} onHangUp  Called after the call has been torn down
 */

/**
 * @typedef {object} VoiceSpeaker
 * @property {(text: string) => void} push  Speaks complete sentences as text arrives
 * @property {() => Promise<void>} end  Speaks the tail and waits for it to finish
 */

/** @typedef {{failed?: boolean, acted?: boolean}} UtteranceResult */

/** @param {VoiceOptions} options */
export function createVoice({ waveform, muteBtn, onInterim, onUtterance, notify, hideNotice, onRateLimit, onHangUp }) {
  const waveformBars = /** @type {HTMLElement[]} */ ([...waveform.querySelectorAll('.waveform-bar')]);
  const micOnIcon = /** @type {SVGElement} */ (muteBtn.querySelector('.mic-on-icon'));
  const micOffIcon = /** @type {SVGElement} */ (muteBtn.querySelector('.mic-off-icon'));

  let isInCall = false;
  let isMuted = false;

  /** @type {ReturnType<typeof setTimeout> | null} */
  let callLimitTimer = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let idleCheckTimer = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let hiddenHangupTimer = null;
  let lastCallActivityAt = 0;

  function markCallActivity() {
    lastCallActivityAt = Date.now();
  }

  /** @type {string | null} */
  let deepgramToken = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let tokenRefreshTimer = null;
  /** @type {WebSocket | null} */
  let sttSocket = null;
  /** @type {WebSocket | null} */
  let ttsSocket = null;
  /** @type {AudioContext | null} */
  let audioContext = null;
  /** @type {MediaStream | null} */
  let micStream = null;
  /** @type {ScriptProcessorNode | null} */
  let micProcessor = null;
  let isPlayingAudio = false;
  let audioInterrupted = false;
  /** @type {'idle' | 'listening' | 'processing' | 'speaking'} */
  let voiceState = 'idle';
  let isProcessingResponse = false;

  const connectionStats = {
    sttConnections: 0,
    ttsConnections: 0,
    sttConnectionsCreated: 0,
    ttsConnectionsCreated: 0,
    /** @type {number | null} */
    lastSTTConnect: null,
    /** @type {number | null} */
    lastTTSConnect: null,
  };

  /** @type {AnalyserNode | null} */
  let micAnalyser = null;
  /** @type {Uint8Array<ArrayBuffer> | null} */
  let micDataArray = null;
  /** @type {number | null} */
  let waveformAnimationId = null;
  /** @type {number | null} */
  let speakingAnimationId = null;

  let ttsPendingFlushes = 0;
  /** @type {Array<() => void>} */
  let ttsFlushResolvers = [];
  let lastTTSConnectTime = 0;
  let voiceRateLimited = false;

  /** @type {AudioContext | null} */
  let playbackContext = null;
  /** @type {AnalyserNode | null} */
  let speakerAnalyser = null;
  /** @type {Uint8Array<ArrayBuffer> | null} */
  let speakerDataArray = null;
  let nextPlayTime = 0;
  /** @type {AudioBufferSourceNode[]} */
  let activeSources = [];
  let hasStartedSpeaking = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let processingTimeout = null;
  /** @type {AbortController | null} */
  let turnController = null;
  /** Resolves once a line already being spoken (the greeting) has flushed. */
  let speechIdle = Promise.resolve();
  // A model-requested hang-up waits until the goodbye has been spoken.
  let deferNextHangup = false;
  let hangupDeferred = false;
  /** @type {string | undefined} */
  let deferredReason;
  /** Which call is current, so a cancelled one stops connecting. */
  let callId = 0;

  function scheduleTokenRefresh() {
    if (tokenRefreshTimer) clearTimeout(tokenRefreshTimer);
    tokenRefreshTimer = setTimeout(async () => {
      if (!isInCall) return;
      try {
        deepgramToken = await getDeepgramToken();
        scheduleTokenRefresh();
      } catch (e) {
        console.error('Token refresh failed:', e);
      }
    }, 50000);
  }

  function cancelTokenRefresh() {
    if (tokenRefreshTimer) {
      clearTimeout(tokenRefreshTimer);
      tokenRefreshTimer = null;
    }
  }

  /** @param {MediaStream} stream */
  function setupMicAnalyser(stream) {
    if (!audioContext) return;
    try {
      micAnalyser = audioContext.createAnalyser();
      micAnalyser.fftSize = 64;
      micAnalyser.smoothingTimeConstant = 0.8;
      audioContext.createMediaStreamSource(stream).connect(micAnalyser);
      micDataArray = new Uint8Array(micAnalyser.frequencyBinCount);
    } catch (e) {
      console.error('Failed to setup mic analyser:', e);
    }
  }

  /**
   * @param {Uint8Array} data
   * @param {number} min
   * @param {number} max
   */
  function drawBars(data, min, max) {
    const barCount = waveformBars.length;
    const step = Math.max(1, Math.floor(data.length / barCount));
    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += data[i * step + j] ?? 0;
      const avg = sum / step;
      const height = Math.max(min, Math.min(max, min + (avg / 255) * (max - min)));
      waveformBars[i].style.height = `${height}px`;
    }
  }

  function updateWaveform() {
    if (micAnalyser && micDataArray) {
      micAnalyser.getByteFrequencyData(micDataArray);
      drawBars(micDataArray, 8, 60);
    }
    waveformAnimationId = requestAnimationFrame(updateWaveform);
  }

  function startWaveformAnimation() {
    if (!waveformAnimationId) waveformAnimationId = requestAnimationFrame(updateWaveform);
  }

  function stopWaveformAnimation() {
    if (waveformAnimationId) {
      cancelAnimationFrame(waveformAnimationId);
      waveformAnimationId = null;
    }
    waveformBars.forEach((bar) => (bar.style.height = '8px'));
  }

  /** @param {typeof voiceState} state */
  function updateWaveformState(state) {
    waveform.classList.remove('idle', 'speaking', 'user-talking', 'processing');

    // Muted and listening: keep the muted visual.
    if (isMuted && state === 'listening') {
      waveform.classList.add('muted');
      stopWaveformAnimation();
      stopSpeakingSimulation();
      return;
    }
    // The agent still answers while muted, so its states override the muted visual.
    if (isMuted && (state === 'processing' || state === 'speaking')) {
      waveform.classList.remove('muted');
    }

    switch (state) {
      case 'listening':
        waveform.classList.add('user-talking');
        startWaveformAnimation();
        break;
      case 'processing':
        waveform.classList.add('processing');
        stopWaveformAnimation();
        break;
      case 'speaking':
        waveform.classList.add('speaking');
        simulateSpeakingWaveform();
        break;
      default:
        waveform.classList.add('idle');
        stopWaveformAnimation();
    }
  }

  function setMuteUi() {
    muteBtn.classList.toggle('muted', isMuted);
    muteBtn.setAttribute('aria-pressed', String(isMuted));
    muteBtn.setAttribute('aria-label', isMuted ? 'Unmute microphone' : 'Mute microphone');
    micOnIcon.style.display = isMuted ? 'none' : 'block';
    micOffIcon.style.display = isMuted ? 'block' : 'none';
  }

  function toggleMute() {
    isMuted = !isMuted;
    setMuteUi();
    if (isMuted) {
      // During processing/speaking the agent's animation keeps playing; the
      // muted visual takes over when the state returns to listening.
      if (voiceState === 'listening' || voiceState === 'idle') {
        waveform.classList.add('muted');
        stopWaveformAnimation();
        stopSpeakingSimulation();
      }
    } else {
      waveform.classList.remove('muted');
      updateWaveformState(voiceState);
    }
  }

  function simulateSpeakingWaveform() {
    stopWaveformAnimation();
    function animateSpeaking() {
      if (speakerAnalyser && speakerDataArray) {
        speakerAnalyser.getByteFrequencyData(speakerDataArray);
        drawBars(speakerDataArray, 6, 50);
      }
      speakingAnimationId = requestAnimationFrame(animateSpeaking);
    }
    if (speakingAnimationId) cancelAnimationFrame(speakingAnimationId);
    speakingAnimationId = requestAnimationFrame(animateSpeaking);
  }

  function stopSpeakingSimulation() {
    if (speakingAnimationId) {
      cancelAnimationFrame(speakingAnimationId);
      speakingAnimationId = null;
    }
  }

  function showWaveform() {
    waveform.classList.add('active');
    updateWaveformState('listening');
  }

  function hideWaveform() {
    waveform.classList.remove('active');
    stopWaveformAnimation();
    stopSpeakingSimulation();
  }

  /** Mints a short-lived Deepgram key. */
  async function getDeepgramToken() {
    const response = await fetch('/api/deepgram-token');
    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      const retryAfter = data?.detail?.retry_after || 60;
      notify(`Too many requests — please wait ${retryAfter}s before starting a new call`, 7000);
      throw userError(`Too many calls started. Please wait ${retryAfter} seconds and try again.`);
    }
    if (!response.ok) throw new Error('Failed to get Deepgram token');
    const data = await response.json();
    return /** @type {string} */ (data.key);
  }

  /** @param {string} token */
  function connectSTT(token) {
    if (sttSocket) {
      console.warn(`STT connection already exists (state: ${sttSocket.readyState}), closing before creating new one`);
      try {
        sttSocket.close();
      } catch {
        // Already closed.
      }
      sttSocket = null;
    }

    return new Promise((resolve, reject) => {
      const params = new URLSearchParams({
        model: 'flux-general-en',
        encoding: 'linear16',
        sample_rate: '16000',
        eot_threshold: '0.7',
        eager_eot_threshold: '0.4',
        eot_timeout_ms: '6000',
      });
      connectionStats.sttConnectionsCreated++;
      connectionStats.lastSTTConnect = Date.now();

      const socket = new WebSocket(`wss://api.deepgram.com/v2/listen?${params}`, ['token', token]);
      sttSocket = socket;
      connectionStats.sttConnections++;

      socket.onopen = () => {
        voiceState = 'listening';
        updateWaveformState('listening');
        resolve(undefined);
      };
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          handleSTTMessage(data);
        } catch (e) {
          console.error('Error parsing STT message:', e);
        }
      };
      socket.onerror = (error) => {
        console.error('STT WebSocket error:', error);
        connectionStats.sttConnections = Math.max(0, connectionStats.sttConnections - 1);
        reject(new Error('Failed to connect to speech recognition'));
      };
      socket.onclose = () => {
        connectionStats.sttConnections = Math.max(0, connectionStats.sttConnections - 1);
        if (sttSocket === socket) sttSocket = null;
      };
      setTimeout(() => {
        if (sttSocket && sttSocket.readyState !== WebSocket.OPEN) {
          sttSocket.close();
          connectionStats.sttConnections = Math.max(0, connectionStats.sttConnections - 1);
          reject(new Error('STT connection timeout'));
        }
      }, 10000);
    });
  }

  /** @param {{type?: string, event?: string, transcript?: string}} data */
  function handleSTTMessage(data) {
    if (data.type !== 'TurnInfo') return;
    const event = data.event;
    const transcript = data.transcript || '';
    if (transcript.trim() || event === 'StartOfTurn') markCallActivity();

    if (event === 'EndOfTurn' && transcript.trim()) {
      onInterim('');
      if (isProcessingResponse) return;
      voiceState = 'processing';
      // The processing animation waits until the reply is requested, so a stuck
      // TTS connect doesn't look like thinking.
      stopAudioPlayback();
      audioInterrupted = false;
      processAndSpeak(transcript);
    } else if (event === 'StartOfTurn' || event === 'SpeechStarted') {
      if (voiceState === 'speaking') {
        audioInterrupted = true;
        turnController?.abort();
        stopAudioPlayback();
        closeTTS();
        voiceState = 'listening';
        updateWaveformState('listening');
      }
    } else if (transcript.trim()) {
      onInterim(transcript);
    }
  }

  function hasTTSSlotAvailable() {
    const hasOpenSocket = ttsSocket !== null && ttsSocket.readyState === WebSocket.OPEN;
    return connectionStats.ttsConnections < MAX_CONCURRENT_TTS || hasOpenSocket;
  }

  async function waitForTTSSlot(timeout = 10000) {
    const startTime = Date.now();
    while (!hasTTSSlotAvailable()) {
      if (Date.now() - startTime > timeout) throw new Error('Timeout waiting for TTS slot');
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  function showRateLimitWarning() {
    onRateLimit(true);
    notify('Voice busy — please wait a moment');
  }

  function hideRateLimitWarning() {
    onRateLimit(false);
    hideNotice();
  }

  /** @param {string} token */
  function tryConnectTTS(token) {
    if (ttsSocket) {
      console.warn(`TTS connection already exists (state: ${ttsSocket.readyState}), closing before creating new one`);
      try {
        ttsSocket.close(1000, 'Creating new connection');
      } catch {
        // Already closed.
      }
      ttsSocket = null;
      connectionStats.ttsConnections = Math.max(0, connectionStats.ttsConnections - 1);
    }

    return new Promise((resolve, reject) => {
      const params = new URLSearchParams({ model: 'aura-2-odysseus-en', encoding: 'linear16', sample_rate: '16000' });
      lastTTSConnectTime = Date.now();
      connectionStats.ttsConnectionsCreated++;
      connectionStats.lastTTSConnect = Date.now();

      const socket = new WebSocket(`wss://api.deepgram.com/v1/speak?${params}`, ['token', token]);
      ttsSocket = socket;
      connectionStats.ttsConnections++;
      ttsPendingFlushes = 0;
      ttsFlushResolvers = [];
      let settled = false;

      socket.onopen = () => {
        if (!settled) {
          settled = true;
          resolve(undefined);
        }
      };
      socket.onmessage = async (event) => {
        if (event.data instanceof Blob) {
          if (audioInterrupted) return;
          const arrayBuffer = await event.data.arrayBuffer();
          queueAudio(pcmToAudioBuffer(new Uint8Array(arrayBuffer)));
          return;
        }
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'Flushed') {
            ttsPendingFlushes = Math.max(0, ttsPendingFlushes - 1);
            if (ttsPendingFlushes === 0 && ttsFlushResolvers.length > 0) {
              ttsFlushResolvers.forEach((r) => r());
              ttsFlushResolvers = [];
            }
          }
        } catch {
          // Not a control message we know.
        }
      };
      socket.onerror = (error) => {
        console.error('TTS WebSocket error:', error);
        connectionStats.ttsConnections = Math.max(0, connectionStats.ttsConnections - 1);
        try {
          socket.close(1000, 'Error cleanup');
        } catch {
          // Already closed.
        }
        if (ttsSocket === socket) ttsSocket = null;
        if (!settled) {
          settled = true;
          reject(new Error('TTS connection failed'));
        }
      };
      socket.onclose = () => {
        connectionStats.ttsConnections = Math.max(0, connectionStats.ttsConnections - 1);
        if (ttsSocket === socket) ttsSocket = null;
        ttsFlushResolvers.forEach((r) => r());
        ttsFlushResolvers = [];
      };
      setTimeout(() => {
        if (!settled && socket.readyState !== WebSocket.OPEN) {
          settled = true;
          connectionStats.ttsConnections = Math.max(0, connectionStats.ttsConnections - 1);
          socket.close();
          reject(new Error('TTS connection timeout'));
        }
      }, 10000);
    });
  }

  /**
   * Opens (or reuses) the TTS socket, following Deepgram's 429 guidance.
   * @param {string | null} token
   */
  async function connectTTS(token) {
    if (ttsSocket && ttsSocket.readyState === WebSocket.OPEN) {
      return;
    }
    if (!token) throw new Error('No Deepgram token');
    if (ttsSocket) {
      console.warn(`Closing stale TTS socket (state: ${ttsSocket.readyState}) before opening new one`);
      try {
        ttsSocket.close(1000, 'Cleanup before new connection');
      } catch {
        // Already closed.
      }
      ttsSocket = null;
      connectionStats.ttsConnections = Math.max(0, connectionStats.ttsConnections - 1);
      await new Promise((r) => setTimeout(r, 500));
    }

    await waitForTTSSlot(10000);

    const maxRetries = 4;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const timeSinceLastConnect = Date.now() - lastTTSConnectTime;
      if (timeSinceLastConnect < TTS_MIN_CONNECT_INTERVAL) {
        await new Promise((r) => setTimeout(r, TTS_MIN_CONNECT_INTERVAL - timeSinceLastConnect));
      }
      try {
        await tryConnectTTS(token);
        if (voiceRateLimited) {
          voiceRateLimited = false;
          hideRateLimitWarning();
        }
        return;
      } catch {
        if (attempt < maxRetries) {
          const backoff = Math.pow(2, attempt) * 1000;
          if (!voiceRateLimited) {
            voiceRateLimited = true;
            showRateLimitWarning();
          }
          await new Promise((r) => setTimeout(r, backoff));
        } else {
          voiceRateLimited = true;
          showRateLimitWarning();
          throw new Error('Voice temporarily unavailable - too many connections. Please wait a moment.');
        }
      }
    }
  }

  /** Sends Flush and resolves once Deepgram reports every flush done. */
  function flushAndWait(timeout = 30000) {
    const socket = ttsSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.resolve();
    ttsPendingFlushes++;
    socket.send(JSON.stringify({ type: 'Flush' }));
    return new Promise((resolve) => {
      /** @type {() => void} */
      const done = () => resolve(undefined);
      ttsFlushResolvers.push(done);
      setTimeout(() => {
        const idx = ttsFlushResolvers.indexOf(done);
        if (idx !== -1) {
          ttsFlushResolvers.splice(idx, 1);
          resolve(undefined);
        }
      }, timeout);
    });
  }

  function closeTTS() {
    ttsFlushResolvers.forEach((r) => r());
    ttsFlushResolvers = [];
    ttsPendingFlushes = 0;
    if (ttsSocket) {
      try {
        ttsSocket.close();
      } catch {
        // Already closed.
      }
      connectionStats.ttsConnections = Math.max(0, connectionStats.ttsConnections - 1);
      ttsSocket = null;
    }
  }

  /** @param {string} text */
  function speak(text) {
    if (text.trim() && ttsSocket && ttsSocket.readyState === WebSocket.OPEN) {
      ttsSocket.send(JSON.stringify({ type: 'Speak', text }));
    }
  }

  /** Speaks streamed text a sentence at a time, holding the unfinished tail. */
  function streamSpeaker() {
    let buffer = '';
    return {
      /** @param {string} text */
      push(text) {
        const parsed = takeSentences(buffer + text);
        buffer = parsed.rest;
        parsed.sentences.forEach(speak);
      },
      async end() {
        if (buffer.trim()) speak(buffer);
        buffer = '';
        if (ttsSocket && ttsSocket.readyState === WebSocket.OPEN) await flushAndWait(15000);
      },
    };
  }

  /**
   * One spoken reply: the callback gets the transcript and a speaker, and runs the turn.
   * @param {string} transcript
   * @returns {Promise<UtteranceResult>}
   */
  async function processAndSpeak(transcript) {
    isProcessingResponse = true;
    const controller = new AbortController();
    turnController = controller;
    /** @type {UtteranceResult} */
    let result = {};
    try {
      await speechIdle;
      if (audioInterrupted || !isInCall) return result;
      await connectTTS(deepgramToken);

      if (voiceState === 'processing') {
        updateWaveformState('processing');
        if (processingTimeout) clearTimeout(processingTimeout);
        // Past the route's 30s timeout, so a stalled reply can't leave the
        // waveform thinking after the turn has already failed.
        processingTimeout = setTimeout(() => {
          if (voiceState === 'processing') {
            console.warn('Processing timeout — no audio received, reverting to listening');
            voiceState = 'listening';
            updateWaveformState('listening');
            isProcessingResponse = false;
          }
        }, 35000);
      }

      const speaker = streamSpeaker();
      result = (await onUtterance(transcript, speaker, controller.signal)) ?? {};
      if (!audioInterrupted && !controller.signal.aborted) await speaker.end();
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        console.error('Error in processAndSpeak:', error);
        result = { failed: true };
      }
      closeTTS();
      if (voiceState === 'processing') {
        voiceState = 'listening';
        updateWaveformState('listening');
      }
    } finally {
      // TTS stays open for reuse; it closes on hang-up or interruption.
      if (turnController === controller) turnController = null;
      isProcessingResponse = false;
      if (processingTimeout) {
        clearTimeout(processingTimeout);
        processingTimeout = null;
      }
      deferNextHangup = false;
      if (hangupDeferred) {
        hangupDeferred = false;
        finishHangup(deferredReason);
      }
    }
    return result;
  }

  /**
   * Speaks a fixed line, such as the greeting. A reply already in progress waits for it.
   * @param {string} text
   */
  function say(text) {
    const run = (async () => {
      await connectTTS(deepgramToken);
      if (!isInCall) return;
      speak(text);
      await flushAndWait(15000);
    })().catch((error) => console.error('Could not speak:', error));
    speechIdle = run;
    return run;
  }

  /**
   * Runs a typed or tapped line through the same path as a spoken one.
   * @param {string} text
   * @returns {Promise<UtteranceResult & {busy?: boolean}>}
   */
  async function respondTo(text) {
    if (!isInCall || isProcessingResponse || !text.trim()) return { busy: true };
    voiceState = 'processing';
    audioInterrupted = false;
    markCallActivity();
    return processAndSpeak(text.trim());
  }

  function initPlaybackContext() {
    if (!playbackContext) {
      const AudioContextClass = audioContextClass();
      playbackContext = new AudioContextClass({ sampleRate: 16000 });
      speakerAnalyser = playbackContext.createAnalyser();
      speakerAnalyser.fftSize = 64;
      speakerAnalyser.smoothingTimeConstant = 0.7;
      speakerDataArray = new Uint8Array(speakerAnalyser.frequencyBinCount);
      speakerAnalyser.connect(playbackContext.destination);
    }
    if (playbackContext.state === 'suspended') playbackContext.resume();
    return playbackContext;
  }

  /** @param {Uint8Array} pcmData */
  function pcmToAudioBuffer(pcmData) {
    const ctx = initPlaybackContext();
    const samples = int16BytesToFloat32(pcmData);
    const audioBuffer = ctx.createBuffer(1, samples.length, 16000);
    audioBuffer.getChannelData(0).set(samples);
    return audioBuffer;
  }

  /** Schedules buffers back to back for gapless playback. @param {AudioBuffer} audioBuffer */
  function queueAudio(audioBuffer) {
    const ctx = initPlaybackContext();
    if (nextPlayTime < ctx.currentTime) nextPlayTime = ctx.currentTime;

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(/** @type {AnalyserNode} */ (speakerAnalyser));
    source.start(nextPlayTime);
    activeSources.push(source);
    isPlayingAudio = true;
    markCallActivity();

    if (!hasStartedSpeaking && voiceState === 'processing') {
      hasStartedSpeaking = true;
      voiceState = 'speaking';
      updateWaveformState('speaking');
      if (processingTimeout) {
        clearTimeout(processingTimeout);
        processingTimeout = null;
      }
    }

    nextPlayTime += audioBuffer.duration;

    source.onended = () => {
      const idx = activeSources.indexOf(source);
      if (idx > -1) activeSources.splice(idx, 1);
      if (activeSources.length === 0) {
        isPlayingAudio = false;
        if (!audioInterrupted && voiceState === 'speaking') {
          voiceState = 'listening';
          updateWaveformState('listening');
          hasStartedSpeaking = false;
        }
      }
    };
  }

  function stopAudioPlayback() {
    const ctx = initPlaybackContext();
    for (const source of activeSources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
    activeSources = [];
    hasStartedSpeaking = false;
    nextPlayTime = ctx.currentTime;
    isPlayingAudio = false;
  }

  /**
   * Opens the microphone. A call cancelled while the browser's permission popup is up must not
   * leave the mic on once the visitor answers it.
   * @param {() => void} assertCurrent  Throws CallCancelled once the call is over
   */
  async function startRecording(assertCurrent) {
    if (micStream) return;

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

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      try {
        assertCurrent();
      } catch (error) {
        stream.getTracks().forEach((track) => track.stop());
        throw error;
      }
      micStream = stream;
      const AudioContextClass = audioContextClass();
      const ctx = new AudioContextClass();
      audioContext = ctx;
      setupMicAnalyser(micStream);

      const source = ctx.createMediaStreamSource(micStream);
      // ScriptProcessorNode is deprecated but gives raw PCM everywhere; 4096
      // frames is ~85ms at 48kHz before downsampling to 16kHz.
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      micProcessor = processor;
      processor.onaudioprocess = (event) => {
        if (isMuted) return;
        if (sttSocket && sttSocket.readyState === WebSocket.OPEN) {
          const downsampled = downsample(event.inputBuffer.getChannelData(0), ctx.sampleRate, 16000);
          sttSocket.send(float32ToInt16(downsampled).buffer);
        }
      };
      source.connect(processor);
      processor.connect(ctx.destination);
    } catch (error) {
      if (error instanceof CallCancelled) throw error;
      console.error('Error starting recording:', error);
      const name = error instanceof Error ? error.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw userError('Microphone permission denied. Please allow microphone access in your browser settings and try again.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        throw userError('No microphone found. Please connect a microphone and try again.');
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        throw userError('Microphone is already in use by another application. Please close other apps using the microphone.');
      } else if (name === 'OverconstrainedError') {
        throw userError('Microphone does not support the required settings. Please try a different microphone.');
      }
      throw userError("Couldn't access your microphone. Please check your browser's microphone settings and try again.");
    }
  }

  function stopRecording() {
    micAnalyser = null;
    micDataArray = null;
    if (micProcessor) {
      micProcessor.disconnect();
      micProcessor = null;
    }
    if (audioContext) {
      audioContext.close();
      audioContext = null;
    }
    if (micStream) {
      micStream.getTracks().forEach((track) => track.stop());
      micStream = null;
    }
  }

  function disconnectVoice() {
    if (sttSocket) {
      try {
        // Sending throws while it is still connecting, and it has to close either way.
        if (sttSocket.readyState === WebSocket.OPEN) sttSocket.send(JSON.stringify({ type: 'CloseStream' }));
        sttSocket.close();
      } catch {
        // Already closed.
      }
      connectionStats.sttConnections = Math.max(0, connectionStats.sttConnections - 1);
      sttSocket = null;
    }
    closeTTS();
    deepgramToken = null;
    isProcessingResponse = false;
  }

  /** @param {number} id  This call's number; hanging up or starting another moves callId on */
  async function startVoiceCall(id) {
    const assertCurrent = () => {
      if (id !== callId) throw new CallCancelled();
    };
    try {
      disconnectVoice();
      isProcessingResponse = false;
      audioInterrupted = false;
      voiceState = 'idle';
      ttsPendingFlushes = 0;
      ttsFlushResolvers = [];
      lastTTSConnectTime = 0;
      hasStartedSpeaking = false;
      voiceRateLimited = false;
      hideRateLimitWarning();

      // Needs the user gesture that started the call.
      initPlaybackContext();

      // The token is fetched alongside the mic request so the permission
      // prompt appears immediately instead of after the round trip.
      let tokenReceivedAt = 0;
      const tokenPromise = getDeepgramToken().then((key) => {
        tokenReceivedAt = Date.now();
        return key;
      });
      tokenPromise.catch(() => {});

      await startRecording(assertCurrent);
      let key = await tokenPromise;
      assertCurrent();
      // The key lives 60s; re-mint it if the visitor sat on the permission prompt.
      if (Date.now() - tokenReceivedAt > 40000) key = await getDeepgramToken();
      assertCurrent();
      deepgramToken = key;
      scheduleTokenRefresh();

      await connectSTT(key);
      assertCurrent();
      showWaveform();
    } catch (error) {
      // Hanging up already cleaned up, and a newer call may own the mic and sockets by now.
      if (id !== callId) throw new CallCancelled();
      console.error('Failed to start voice call:', error);
      cancelTokenRefresh();
      stopRecording();
      disconnectVoice();
      throw error;
    }
  }

  function endVoiceCall() {
    cancelTokenRefresh();
    stopRecording();
    stopAudioPlayback();
    disconnectVoice();
    hideWaveform();
    voiceState = 'idle';
    audioInterrupted = false;
    if (isMuted) {
      isMuted = false;
      setMuteUi();
      waveform.classList.remove('muted');
    }
    if (processingTimeout) {
      clearTimeout(processingTimeout);
      processingTimeout = null;
    }
  }

  function startCallWatchdogs() {
    stopCallWatchdogs();
    markCallActivity();
    callLimitTimer = setTimeout(() => hangUp('Call ended: calls are limited to 5 minutes.'), MAX_CALL_MS);
    idleCheckTimer = setInterval(() => {
      const busy = voiceState === 'processing' || voiceState === 'speaking' || isPlayingAudio;
      if (busy) markCallActivity();
      else if (Date.now() - lastCallActivityAt > IDLE_HANGUP_MS) hangUp('Call ended after a minute of silence.');
    }, 5000);
    if (document.hidden) onCallVisibilityChange();
  }

  function stopCallWatchdogs() {
    if (callLimitTimer) clearTimeout(callLimitTimer);
    if (idleCheckTimer) clearInterval(idleCheckTimer);
    if (hiddenHangupTimer) clearTimeout(hiddenHangupTimer);
    callLimitTimer = idleCheckTimer = hiddenHangupTimer = null;
  }

  function onCallVisibilityChange() {
    if (!isInCall) return;
    if (hiddenHangupTimer) clearTimeout(hiddenHangupTimer);
    hiddenHangupTimer = document.hidden
      ? setTimeout(() => hangUp('Call ended because the tab was in the background.'), HIDDEN_HANGUP_MS)
      : null;
  }

  /**
   * The next hang-up waits until the line being spoken has finished, so a model's
   * goodbye isn't cut off. The End call button doesn't set this, and stays immediate.
   */
  function deferHangup() {
    deferNextHangup = true;
  }

  /**
   * Ends the call. A reason is shown when the call ends on its own rather than from the button.
   * @param {string} [reason]
   */
  function finishHangup(reason) {
    if (!isInCall) return;
    isInCall = false;
    callId++;
    hangupDeferred = false;
    deferNextHangup = false;
    turnController?.abort();
    stopCallWatchdogs();
    endVoiceCall();
    onHangUp(reason);
  }

  /** @param {string} [reason] */
  function hangUp(reason) {
    if (!isInCall) return;
    if (deferNextHangup) {
      deferNextHangup = false;
      hangupDeferred = true;
      deferredReason = reason;
      return;
    }
    finishHangup(reason);
  }

  /**
   * Starts a call; rejects (with `userFacing` set when the message is safe to show) if it can't.
   * Hanging up before it connects resolves quietly, with `inCall` false.
   */
  async function start() {
    if (isInCall) return;
    isInCall = true;
    const id = ++callId;
    try {
      await startVoiceCall(id);
      startCallWatchdogs();
    } catch (error) {
      if (error instanceof CallCancelled) return;
      isInCall = false;
      throw error;
    }
  }

  muteBtn.addEventListener('click', () => {
    if (isInCall) toggleMute();
  });
  document.addEventListener('visibilitychange', onCallVisibilityChange);
  // Closing or navigating away releases the mic and sockets right away.
  window.addEventListener('pagehide', () => {
    if (isInCall) {
      isInCall = false;
      stopCallWatchdogs();
      endVoiceCall();
    }
  });

  /** Console helper for debugging connection state. */
  /** @type {any} */ (window).checkVoiceConnections = () => {
    /** @param {WebSocket | null} s */
    const describe = (s) => ({
      exists: s !== null,
      state: s ? s.readyState : null,
      stateName: s ? ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][s.readyState] : null,
    });
    const status = { stt: describe(sttSocket), tts: describe(ttsSocket), stats: { ...connectionStats }, voiceState, isProcessingResponse };
    console.table(status);
    return status;
  };

  return {
    start,
    hangUp,
    deferHangup,
    say,
    respondTo,
    get inCall() {
      return isInCall;
    },
    get busy() {
      return isProcessingResponse;
    },
  };
}
