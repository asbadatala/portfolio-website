// The desk scene. The typing video loops until a call: call-answer plays once,
// then the on-the-phone frame of marble-call-full-astra.mp4 holds with a pulsing
// ring, and call-end plays on hang-up. The call clips stay unloaded until a call
// starts (preload=none).

/** Where the phone rests against his ear in marble-call-full-astra.mp4, measured on the 3840×2160 frame. */
export const PHONE_IN_VIDEO = { x: 1941, y: 765 };

/**
 * The clip only holds the phone to his ear between these timestamps; outside them
 * he is typing or putting it down, so the call scene loops just this stretch.
 */
export const PHONE_HOLD = { start: 4.75, end: 5.12 };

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
    if (rings.hidden || reducedMotion.matches) return;
    if (call.currentTime >= PHONE_HOLD.end) call.currentTime = PHONE_HOLD.start;
  });

  function reset() {
    token += 1;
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
        return;
      }
      call.play().catch(() => {});
    };
    const seek = () => {
      // Seeking fires 'seeked'; a paused clip paints that frame once it lands.
      call.addEventListener('seeked', () => {
        answer.classList.remove('active');
        answer.pause();
        play();
      }, { once: true });
      call.currentTime = PHONE_HOLD.start;
    };
    if (call.readyState >= 1) seek();
    else call.addEventListener('loadedmetadata', seek, { once: true });
  }

  function callStarted() {
    const current = ++token;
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
