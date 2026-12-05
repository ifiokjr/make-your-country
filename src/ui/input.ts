import type { Camera } from "../render/camera.ts";

/** Movement (CSS px) before a press counts as a drag rather than a tap. */
const TAP_SLOP = 8;
const KEY_PAN_SPEED = 620;
const BUTTON_ZOOM = 1.7;

export interface MapInputHandlers {
  tap(x: number, y: number): void;
  attack(): void;
  /** Buy from the shop: 0 infantry, 1 tank, 2 warship, 3 jet. */
  buy(index: number): void;
  form(): void;
  cycleStrength(): void;
  fit(): void;
  findMe(): void;
  escape(): void;
}

interface TrackedPointer {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTime: number;
}

/**
 * Touch, mouse and keyboard control of the map. Drag pans with momentum,
 * pinch and wheel zoom around the gesture, a short press selects.
 */
export class MapInput {
  enabled = false;
  private readonly pointers = new Map<number, TrackedPointer>();
  private dragged = false;
  private lastPinch: { distance: number; x: number; y: number } | null = null;
  private velocity = { x: 0, y: 0, time: 0 };
  /** Continuous pan direction from held keys and D-pad buttons. */
  private readonly heldKeys = new Set<string>();
  private readonly heldButtons = new Map<number, readonly [number, number]>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
    private readonly handlers: MapInputHandlers,
  ) {
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    canvas.addEventListener("pointerup", (e) => this.onUp(e));
    canvas.addEventListener("pointercancel", (e) => this.onCancel(e));
    canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    window.addEventListener("keydown", (e) => this.onKeyDown(e));
    window.addEventListener("keyup", (e) => this.heldKeys.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => {
      this.heldKeys.clear();
      this.heldButtons.clear();
    });
  }

  /** Bind a hold-to-pan button; `direction` is the screen drag it simulates. */
  bindPanButton(button: HTMLButtonElement, direction: readonly [number, number]): void {
    const release = (e: PointerEvent): void => {
      this.heldButtons.delete(e.pointerId);
      button.classList.remove("is-held");
    };
    button.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      this.heldButtons.set(e.pointerId, direction);
      button.classList.add("is-held");
      this.camera.stop();
    });
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
    // Keyboard activation of the button nudges once.
    button.addEventListener("click", (e) => {
      if (e.detail === 0) this.camera.panBy(direction[0] * 160, direction[1] * 160, false);
    });
  }

  zoomButton(direction: 1 | -1): void {
    this.camera.zoomAt(direction > 0 ? BUTTON_ZOOM : 1 / BUTTON_ZOOM, this.camera.width / 2, this.camera.height / 2, false);
  }

  /** Apply held keys/buttons. Called every frame. */
  update(dt: number): void {
    let dx = 0;
    let dy = 0;
    if (this.enabled) {
      const k = this.heldKeys;
      if (k.has("arrowleft") || k.has("a")) dx += 1;
      if (k.has("arrowright") || k.has("d")) dx -= 1;
      if (k.has("arrowup") || k.has("w")) dy += 1;
      if (k.has("arrowdown") || k.has("s")) dy -= 1;
    }
    for (const [bx, by] of this.heldButtons.values()) {
      dx += bx;
      dy += by;
    }
    if (dx !== 0 || dy !== 0) {
      const length = Math.hypot(dx, dy);
      this.camera.panBy((dx / length) * KEY_PAN_SPEED * dt, (dy / length) * KEY_PAN_SPEED * dt, true);
    }
  }

  private local(e: PointerEvent | WheelEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  private onDown(e: PointerEvent): void {
    if (!this.enabled) return;
    this.canvas.setPointerCapture(e.pointerId);
    const [x, y] = this.local(e);
    this.pointers.set(e.pointerId, { x, y, startX: x, startY: y, startTime: performance.now() });
    if (this.pointers.size === 1) this.dragged = false;
    this.camera.stop();
    this.velocity = { x: 0, y: 0, time: performance.now() };
    this.lastPinch = null;
  }

  private onMove(e: PointerEvent): void {
    const pointer = this.pointers.get(e.pointerId);
    if (!pointer || !this.enabled) return;
    const [x, y] = this.local(e);
    const dx = x - pointer.x;
    const dy = y - pointer.y;
    pointer.x = x;
    pointer.y = y;

    if (this.pointers.size >= 2) {
      this.dragged = true;
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const mx = (a!.x + b!.x) / 2;
      const my = (a!.y + b!.y) / 2;
      if (this.lastPinch) {
        this.camera.panBy(mx - this.lastPinch.x, my - this.lastPinch.y, true);
        if (this.lastPinch.distance > 0) this.camera.zoomAt(distance / this.lastPinch.distance, mx, my, true);
      }
      this.lastPinch = { distance, x: mx, y: my };
      return;
    }

    if (!this.dragged && Math.hypot(x - pointer.startX, y - pointer.startY) > TAP_SLOP) {
      this.dragged = true;
      this.canvas.classList.add("is-dragging");
    }
    if (!this.dragged) return;
    this.camera.panBy(dx, dy, true);
    const now = performance.now();
    const elapsed = Math.max(1, now - this.velocity.time) / 1000;
    // Smoothed velocity for the release fling.
    this.velocity = { x: this.velocity.x * 0.6 + (dx / elapsed) * 0.4, y: this.velocity.y * 0.6 + (dy / elapsed) * 0.4, time: now };
  }

  private onUp(e: PointerEvent): void {
    const pointer = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    this.canvas.classList.remove("is-dragging");
    if (!pointer || !this.enabled) return;
    if (this.pointers.size > 0) {
      this.lastPinch = null;
      return;
    }
    if (!this.dragged && performance.now() - pointer.startTime < 600) {
      this.handlers.tap(pointer.x, pointer.y);
      return;
    }
    const idle = performance.now() - this.velocity.time;
    if (this.dragged && idle < 80) this.camera.fling(this.velocity.x, this.velocity.y);
  }

  private onCancel(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    this.lastPinch = null;
    this.canvas.classList.remove("is-dragging");
  }

  private onWheel(e: WheelEvent): void {
    if (!this.enabled) return;
    e.preventDefault();
    const [x, y] = this.local(e);
    // Trackpad pinches arrive as ctrl+wheel with small deltas; mouse wheels as big steps.
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const factor = Math.exp(-delta * (e.ctrlKey ? 0.012 : 0.0022));
    this.camera.zoomAt(factor, x, y, e.ctrlKey || Math.abs(delta) < 40);
  }

  private onKeyDown(e: KeyboardEvent): void {
    const key = e.key.toLowerCase();
    if (key === "escape") {
      this.handlers.escape();
      return;
    }
    if (!this.enabled) return;
    if (e.target instanceof HTMLInputElement) return;
    if (["arrowleft", "arrowright", "arrowup", "arrowdown", "w", "a", "s", "d"].includes(key)) {
      e.preventDefault();
      this.heldKeys.add(key);
      this.camera.stop();
      return;
    }
    switch (key) {
      case "+":
      case "=":
        this.zoomButton(1);
        break;
      case "-":
      case "_":
        this.zoomButton(-1);
        break;
      case "f":
        this.handlers.fit();
        break;
      case "c":
      case "m":
        this.handlers.findMe();
        break;
      case "e":
        if (!e.repeat) this.handlers.form();
        break;
      case "1":
      case "2":
      case "3":
      case "4":
        // Holding a number keeps buying through the keyboard's own auto-repeat.
        this.handlers.buy(Number(key) - 1);
        break;
      case "q":
        if (!e.repeat) this.handlers.cycleStrength();
        break;
      case " ":
      case "enter":
        if (e.target instanceof HTMLButtonElement && key === "enter") return;
        e.preventDefault();
        if (!e.repeat) this.handlers.attack();
        break;
      default:
        return;
    }
  }
}
