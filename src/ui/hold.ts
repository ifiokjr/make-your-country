/** Seconds before a held button starts repeating, then between repeats. */
const HOLD_DELAY_MS = 420;
const HOLD_INTERVAL_MS = 120;

/**
 * Make a button fire once on press and keep firing while held (touch, mouse or
 * pen). Keyboard activation (Enter/Space) stays a plain click.
 */
export function bindHoldRepeat(button: HTMLButtonElement, action: () => void): void {
  let delay = 0;
  let interval = 0;
  const stop = (): void => {
    window.clearTimeout(delay);
    window.clearInterval(interval);
  };
  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || button.disabled) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    stop();
    action();
    delay = window.setTimeout(() => {
      interval = window.setInterval(() => {
        if (button.disabled) stop();
        else action();
      }, HOLD_INTERVAL_MS);
    }, HOLD_DELAY_MS);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) button.addEventListener(type, stop);
  // Pointer presses are handled above; a click with no pointer (detail 0) is the keyboard.
  button.addEventListener("click", (event) => {
    if (event.detail === 0) action();
  });
}
