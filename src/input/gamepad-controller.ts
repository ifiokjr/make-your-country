import { PadReader, type PadFrame, type PadSnapshot } from "./gamepad.ts";

/** What we need from a connected pad; real `Gamepad`s and the dev fake both fit. */
export interface PadSource extends PadSnapshot {
  index: number;
  id: string;
  connected: boolean;
  mapping: string;
  vibrationActuator?: Pick<GamepadHapticActuator, "playEffect"> | null;
}

export type Rumble = "capture" | "loss" | "victory";

const RUMBLES: Record<Rumble, GamepadEffectParameters> = {
  capture: { duration: 90, strongMagnitude: 0.15, weakMagnitude: 0.55 },
  loss: { duration: 220, strongMagnitude: 0.7, weakMagnitude: 0.3 },
  victory: { duration: 600, strongMagnitude: 0.6, weakMagnitude: 0.8 },
};

/**
 * Polls the Gamepad API once per frame, follows hot-plugging, and tracks whether
 * the controller or touch/mouse was used last (for on-screen button hints).
 */
export class GamepadInput {
  private readonly reader = new PadReader();
  private readonly connected = new Set<number>();
  private active: PadSource | null = null;
  private usingPad = false;

  constructor(
    private readonly notify: (message: string) => void,
    private readonly onModeChange: (usingPad: boolean) => void,
  ) {
    window.addEventListener("gamepadconnected", () => this.scan());
    window.addEventListener("gamepaddisconnected", () => this.scan());
    // Touch or mouse takes over the hints as soon as it is used.
    window.addEventListener("pointerdown", () => this.setMode(false), true);
  }

  /** Read the active pad. Returns `null` when no controller is connected. */
  poll(dt: number): PadFrame | null {
    const pads = this.scan();
    const pad = pads.find((p) => p.mapping === "standard") ?? pads[0] ?? null;
    if (pad?.index !== this.active?.index) this.reader.reset();
    this.active = pad;
    if (!pad) return null;
    const frame = this.reader.read(pad, dt);
    if (frame.active) this.setMode(true);
    return frame;
  }

  rumble(kind: Rumble): void {
    void this.active?.vibrationActuator?.playEffect("dual-rumble", RUMBLES[kind]).catch(() => undefined);
  }

  /** Current pads, announcing any that appeared or vanished since last time. */
  private scan(): PadSource[] {
    const list: ReadonlyArray<PadSource | null> = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    const pads = list.filter((p): p is PadSource => p !== null && p.connected);
    const now = new Set(pads.map((p) => p.index));
    for (const index of now) if (!this.connected.has(index)) this.notify("Controller connected");
    for (const index of this.connected) if (!now.has(index)) this.notify("Controller disconnected");
    this.connected.clear();
    for (const index of now) this.connected.add(index);
    if (pads.length === 0) this.setMode(false);
    return pads;
  }

  private setMode(usingPad: boolean): void {
    if (this.usingPad === usingPad) return;
    this.usingPad = usingPad;
    this.onModeChange(usingPad);
  }
}
