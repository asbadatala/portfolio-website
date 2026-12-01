// The desk scene. The typing video loops until a call: call-answer plays once,
// then marble-call-full-astra.mp4 plays through the phone-at-ear hold and pauses
// on that frame, and call-end plays on hang-up. The call clips stay unloaded until
// a call starts (preload=none).

/** Where the phone rests against his ear in marble-call-full-astra.mp4, measured on the 3840×2160 frame. */
export const PHONE_IN_VIDEO = { x: 1941, y: 765 };

/**
 * The clip only holds the phone to his ear between these timestamps; outside them
 * he is typing or putting it down.
 */
export const PHONE_HOLD = { start: 4.75, end: 5.12 };

/**
 * What the on-call video should do on each `timeupdate` while the rings are visible.
 * @param {{ frozen: boolean }} state
 * @param {number} time
 * @returns {{ frozen: boolean, seek?: number, pause?: boolean }}
 */
export function nextCallHoldAction(state, time) {
  if (state.frozen) {
    if (time > PHONE_HOLD.end + 0.02) return { frozen: true, seek: PHONE_HOLD.end, pause: true };
    return { frozen: true };
  }
  if (time < PHONE_HOLD.start - 0.05) return { frozen: false, seek: PHONE_HOLD.start };
  if (time >= PHONE_HOLD.end) return { frozen: true, seek: PHONE_HOLD.end, pause: true };
  return { frozen: false };
}

/**
 * Where a point in a video's own pixels lands in the box that shows it with
 * object-fit: cover. `scale` is box pixels per video pixel.
 * @param {{width: number, height: number}} box
 * @param {{x: number, y: number, videoWidth: number, videoHeight: number}} point
 * @returns {{x: number, y: number, scale: number}}
 */
export function coverPoint(box, point) {
  const scale = Math.max(box.width / point.videoWidth, box.height / point.videoHeight);
  return {
    x: point.x * scale + (box.width - point.videoWidth * scale) / 2,
    y: point.y * scale + (box.height - point.videoHeight * scale) / 2,
    scale,
  };
}

/** @param {HTMLElement} desk */
export function createDesk(desk) {
  const scene = /** @type {HTMLElement} */ (desk.querySelector('.desk-scene'));
  const typing = /** @type {HTMLVideoElement} */ (desk.querySelector('#desk-typing'));
  const answer = /** @type {HTMLVideoElement} */ (desk.querySelector('#call-answer-vid'));
  const call = /** @type {HTMLVideoElement} */ (desk.querySelector('#desk-call'));
  const end = /** @type {HTMLVideoElement} */ (desk.querySelector('#call-end-vid'));
  const rings = /** @type {HTMLElement} */ (desk.querySelector('#call-rings'));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Mobile browsers can block autoplay (iOS Low Power Mode, Android Data Saver):
  // retry, and if it's still blocked, start on the first tap anywhere.
  typing.muted = true;
  typing.play().catch(() => {
    const startOnGesture = () => {
      typing.play().catch(() => {});
      document.removeEventListener('touchstart', startOnGesture);
      document.removeEventListener('click', startOnGesture);
    };
    document.addEventListener('touchstart', startOnGesture, { passive: true });
    document.addEventListener('click', startOnGesture);
  });

  /** Bumped on every start and end, so a clip that finishes late can't reopen the call scene. */
  let token = 0;
  /** Once the hold segment reaches `PHONE_HOLD.end`, stay on that frame until hang-up. */
  let callHold = { frozen: false };

  function placeRings() {
    if (!call.videoWidth) return;
    const box = scene.getBoundingClientRect();
    const point = coverPoint(
      { width: box.width, height: box.height },
      { ...PHONE_IN_VIDEO, videoWidth: call.videoWidth, videoHeight: call.videoHeight },
    );
    rings.style.left = `${point.x}px`;
    rings.style.top = `${point.y}px`;
    rings.style.setProperty('--ring-scale', String(point.scale));
  }

  new ResizeObserver(placeRings).observe(scene);

  call.addEventListener('timeupdate', () => {
    if (rings.hidden || reducedMotion.matches || call.seeking) return;
    const action = nextCallHoldAction(callHold, call.currentTime);
    callHold = { frozen: action.frozen };
    if (action.seek !== undefined) call.currentTime = action.seek;
    if (action.pause) call.pause();
  });

  function reset() {
    token += 1;
    callHold = { frozen: false };
    for (const video of [answer, call, end]) {
      video.classList.remove('active');
      video.pause();
    }
    rings.hidden = true;
  }

  /** @param {number} current */
  function holdPhone(current) {
    if (current !== token) return;
    call.classList.add('active');
    rings.hidden = false;
    placeRings();
    const play = () => {
      if (current !== token) return;
      if (reducedMotion.matches) {
        call.pause();
        call.currentTime = PHONE_HOLD.end;
        callHold = { frozen: true };
        return;
      }
      call.play().catch(() => {});
    };
    const seek = () => {
      // load() also fires 'seeked' (back to 0). Only the seek that lands in the
      // hold window counts, or the call plays the typing frames under the rings.
      const onSeeked = () => {
        if (Math.abs(call.currentTime - PHONE_HOLD.start) > 0.35) return;
        call.removeEventListener('seeked', onSeeked);
        answer.classList.remove('active');
        answer.pause();
        play();
      };
      call.addEventListener('seeked', onSeeked);
      if (Math.abs(call.currentTime - PHONE_HOLD.start) <= 0.05) onSeeked();
      else call.currentTime = PHONE_HOLD.start;
    };
    if (call.readyState >= 1) seek();
    else call.addEventListener('loadedmetadata', seek, { once: true });
  }

  function callStarted() {
    const current = ++token;
    callHold = { frozen: false };
    end.classList.remove('active');
    end.pause();
    // Buffer the later clips during the answer, without fetching them before a call.
    call.load();
    end.load();
    answer.currentTime = 0;
    answer.classList.add('active');
    answer.addEventListener('ended', () => holdPhone(current), { once: true });
    answer.play().catch(() => holdPhone(current));
  }

  function callEnded() {
    const current = ++token;
    rings.hidden = true;
    answer.classList.remove('active');
    answer.pause();
    end.currentTime = 0;
    end.classList.add('active');
    end
      .play()
      .then(() => {
        // Drop the phone scene once the hang-up clip covers it, so the typing
        // loop is what's left when the clip fades out.
        setTimeout(() => {
          if (current !== token) return;
          call.classList.remove('active');
          call.pause();
        }, 200);
      })
      .catch(() => {
        if (current === token) reset();
      });
    end.addEventListener('ended', () => {
      if (current === token) end.classList.remove('active');
    }, { once: true });
  }

  return { reset, callStarted, callEnded };
}
