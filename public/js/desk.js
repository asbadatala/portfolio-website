// The desk scene: the looping typing video, plus the call-answer and call-end
// clips that play over it when a voice call starts and ends.

/** @param {HTMLElement} desk */
export function createDesk(desk) {
  const typing = /** @type {HTMLVideoElement} */ (desk.querySelector('#desk-typing'));
  const answer = /** @type {HTMLVideoElement} */ (desk.querySelector('#call-answer-vid'));
  const end = /** @type {HTMLVideoElement} */ (desk.querySelector('#call-end-vid'));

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

  function reset() {
    for (const video of [answer, end]) {
      video.classList.remove('active');
      video.pause();
    }
  }

  function callStarted() {
    end.classList.remove('active');
    end.pause();
    answer.currentTime = 0;
    answer.classList.add('active');
    answer.play().catch(() => {});
  }

  function callEnded() {
    end.currentTime = 0;
    end.classList.add('active');
    end
      .play()
      .then(() => {
        setTimeout(() => {
          answer.classList.remove('active');
          answer.pause();
        }, 200);
      })
      // Background tabs may refuse to play; just reset the clips.
      .catch(reset);
    end.addEventListener('ended', () => end.classList.remove('active'), { once: true });
  }

  return { reset, callStarted, callEnded };
}
