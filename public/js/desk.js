// The desk scene. The typing video loops until a call: call-answer plays once
// from the start and stays on its last frame (phone at ear) until hang-up.
// call-end plays on hang-up. Seeking into marble-call-full-astra.mp4 is wrong
// here: its only keyframe before the ear pose is t=0 (phone on the desk), so a
// seek paints that frame and timeupdate seeks again. The call clips stay
// unloaded until a call starts (preload=none).

/** Where the phone rests against his ear in marble-call-full-astra.mp4, measured on the 3840×2160 frame. */
export const PHONE_IN_VIDEO = { x: 1941, y: 765 };

/**
 * The ear pose inside marble-call-full-astra.mp4. Kept so the ring anchor stays
 * tied to the measured plate; the pickup clip is that same frame at its own size.
 * Playback does not seek here — the file's previous keyframe is the phone on the desk.
 */
export const PHONE_HOLD = { start: 4.75, end: 5.12 };

/** Plate the phone point was measured on. */
const PHONE_PLATE = { width: 3840, height: 2160 };

/**
 * Phone anchor in a video that shows the same frame as the measured plate.
 * @param {number} videoWidth
 * @param {number} videoHeight
 * @returns {{x: number, y: number, videoWidth: number, videoHeight: number}}
 */
export function phoneInFrame(videoWidth, videoHeight) {
  return {
    x: PHONE_IN_VIDEO.x * (videoWidth / PHONE_PLATE.width),
    y: PHONE_IN_VIDEO.y * (videoHeight / PHONE_PLATE.height),
    videoWidth,
    videoHeight,
  };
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
  const videoStack = /** @type {HTMLElement} */ (desk.querySelector('.desk-video-stack') ?? scene);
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
    const video = answer.videoWidth ? answer : call;
    if (!video.videoWidth) return;
    const box = videoStack.getBoundingClientRect();
    const point = coverPoint(
      { width: box.width, height: box.height },
      phoneInFrame(video.videoWidth, video.videoHeight),
    );
    rings.style.left = `${point.x}px`;
    rings.style.top = `${point.y}px`;
    rings.style.setProperty('--ring-scale', String(point.scale));
  }

  new ResizeObserver(placeRings).observe(videoStack);

  function reset() {
    token += 1;
    for (const video of [answer, call, end]) {
      video.classList.remove('active');
      video.pause();
    }
    rings.hidden = true;
  }

  /** Last frame of the pickup is the phone at his ear. Leave it painted; do not seek.
   * @param {number} current
   */
  function holdPickup(current) {
    if (current !== token) return;
    rings.hidden = false;
    placeRings();
  }

  function callStarted() {
    const current = ++token;
    end.classList.remove('active');
    end.pause();
    call.classList.remove('active');
    call.pause();
    // Buffer hang-up only. Loading the full call clip seeks it to t=0 (phone on
    // the desk) and a later currentTime into the ear pose seeks again from that keyframe.
    end.load();
    answer.classList.add('active');
    if (reducedMotion.matches) {
      const showStill = () => {
        if (current !== token) return;
        const endAt = Number.isFinite(answer.duration) ? answer.duration : 0;
        if (endAt > 0 && Math.abs(answer.currentTime - endAt) > 0.05) {
          answer.addEventListener('seeked', () => holdPickup(current), { once: true });
          answer.currentTime = endAt;
        } else holdPickup(current);
      };
      if (answer.readyState >= 1) showStill();
      else {
        answer.addEventListener('loadedmetadata', showStill, { once: true });
        answer.load();
      }
      return;
    }
    answer.addEventListener('ended', () => holdPickup(current), { once: true });
    const playPickup = () => {
      if (current !== token) return;
      answer.play().catch(() => holdPickup(current));
    };
    // Rewind only when a previous call left the playhead at the end. Assigning
    // currentTime while it is already 0 still seeks on some browsers.
    if (answer.currentTime > 0.05) {
      answer.addEventListener('seeked', playPickup, { once: true });
      answer.currentTime = 0;
    } else {
      playPickup();
    }
  }

  function callEnded() {
    const current = ++token;
    rings.hidden = true;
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
          for (const video of [answer, call]) {
            video.classList.remove('active');
            video.pause();
          }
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
