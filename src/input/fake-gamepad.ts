/**
 * Dev-only stand-in for a physical controller: replaces `navigator.getGamepads()`
 * with one scripted "standard" pad so a real session can be driven from the console.
 * Loaded only when `import.meta.env.DEV`; never part of a production build.
 */
import { PAD_BUTTONS, type PadButton } from "./gamepad.ts";
import type { PadSource } from "./gamepad-controller.ts";

export interface FakePad {
  readonly pad: PadSource;
  hold(button: PadButton, value?: number): void;
  release(button: PadButton): void;
  stick(side: "left" | "right", x: number, y: number): void;
  unplug(): void;
  plug(): void;
}

export function installFakeGamepad(): FakePad {
  const buttons = PAD_BUTTONS.map(() => ({ value: 0, pressed: false, touched: false }));
  const axes = [0, 0, 0, 0];
  const pad: PadSource = { index: 0, id: "Fake Xbox Controller (STANDARD GAMEPAD)", connected: true, mapping: "standard", buttons, axes, vibrationActuator: null };
  Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [pad.connected ? pad : null] });
  const set = (button: PadButton, value: number): void => {
    const b = buttons[PAD_BUTTONS.indexOf(button)]!;
    b.value = value;
    b.pressed = value >= 0.5;
    b.touched = value > 0;
  };
  return {
    pad,
    hold: (button, value = 1) => set(button, value),
    release: (button) => set(button, 0),
    stick: (side, x, y) => {
      const offset = side === "left" ? 0 : 2;
      axes[offset] = x;
      axes[offset + 1] = y;
    },
    unplug: () => {
      pad.connected = false;
    },
    plug: () => {
      pad.connected = true;
    },
  };
}
