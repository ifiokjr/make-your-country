/**
 * Pure gamepad logic (no DOM): deadzones, edge-triggered buttons, held-direction
 * repeat, and picking a target by direction. Fed plain snapshots so it can be
 * tested without a browser or a physical controller.
 */
import { STRENGTHS, type Strength } from "../game/balance.ts";
import { UNIT_KINDS, type UnitKind } from "../game/units.ts";

/** Buttons of the W3C "standard" gamepad mapping (what Xbox controllers report). */
export const PAD_BUTTONS = ["a", "b", "x", "y", "lb", "rb", "lt", "rt", "view", "menu", "ls", "rs", "up", "down", "left", "right"] as const;
export type PadButton = (typeof PAD_BUTTONS)[number];

/** The parts of a `Gamepad` we read; real pads and test fakes both fit. */
export interface PadSnapshot {
  buttons: ReadonlyArray<{ value: number; pressed: boolean }>;
  axes: readonly number[];
}

export type Vector = readonly [number, number];

export const STICK_DEADZONE = 0.2;
/** A digital press needs this much travel (triggers are analog). */
const PRESS_THRESHOLD = 0.5;
/** A stick counts as a direction "push" beyond this. */
const DIRECTION_THRESHOLD = 0.55;
export const REPEAT_DELAY = 0.42;
export const REPEAT_INTERVAL = 0.16;
/** A held button (Y to buy) repeats faster than a held direction. */
export const BUTTON_REPEAT_INTERVAL = 0.12;

/** Radial deadzone, rescaled so output still runs smoothly from 0 to 1. */
export function applyDeadzone(x: number, y: number, deadzone = STICK_DEADZONE): Vector {
  const magnitude = Math.hypot(x, y);
  if (magnitude <= deadzone) return [0, 0];
  const scaled = Math.min(1, (magnitude - deadzone) / (1 - deadzone));
  return [(x / magnitude) * scaled, (y / magnitude) * scaled];
}

/** Repeats a held direction: once on push, again after a delay, then at a steady rate. */
class DirectionRepeater {
  private held: Vector | null = null;
  private timer = 0;

  update(direction: Vector | null, dt: number): Vector | null {
    if (!direction) {
      this.held = null;
      return null;
    }
    const changed = !this.held || Math.sign(this.held[0]) !== Math.sign(direction[0]) || Math.sign(this.held[1]) !== Math.sign(direction[1]);
    if (changed) {
      this.held = direction;
      this.timer = REPEAT_DELAY;
      return direction;
    }
    this.held = direction;
    this.timer -= dt;
    if (this.timer > 0) return null;
    this.timer += REPEAT_INTERVAL;
    return direction;
  }
}

export interface PadFrame {
  /** Buttons that went down this frame (edge-triggered: no repeat while held). */
  pressed: ReadonlySet<PadButton>;
  /** Pressed this frame, or held long enough to repeat (for hold-to-repeat actions). */
  repeated: ReadonlySet<PadButton>;
  held: ReadonlySet<PadButton>;
  leftStick: Vector;
  rightStick: Vector;
  /** Analog trigger travel, 0..1. */
  leftTrigger: number;
  rightTrigger: number;
  /** Right stick, with repeat: picks targets in game (the D-pad runs the shop and strength there). */
  aim: Vector | null;
  /** D-pad or left stick, with repeat: moves focus in menus. */
  menu: Vector | null;
  /** Anything at all was touched this frame. */
  active: boolean;
}

function dpadVector(held: ReadonlySet<PadButton>): Vector | null {
  const x = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0);
  const y = (held.has("down") ? 1 : 0) - (held.has("up") ? 1 : 0);
  return x === 0 && y === 0 ? null : [x, y];
}

function stickDirection(stick: Vector): Vector | null {
  return Math.hypot(stick[0], stick[1]) >= DIRECTION_THRESHOLD ? stick : null;
}

/** Turns successive snapshots into edge-triggered presses and repeating directions. */
export class PadReader {
  private previous = new Set<PadButton>();
  /** Seconds until each held button repeats. */
  private readonly holdTimers = new Map<PadButton, number>();
  private readonly aimRepeat = new DirectionRepeater();
  private readonly menuRepeat = new DirectionRepeater();

  reset(): void {
    this.previous = new Set();
    this.holdTimers.clear();
    this.aimRepeat.update(null, 0);
    this.menuRepeat.update(null, 0);
  }

  read(pad: PadSnapshot, dt: number): PadFrame {
    const held = new Set<PadButton>();
    PAD_BUTTONS.forEach((name, i) => {
      const button = pad.buttons[i];
      if (button && (button.pressed || button.value >= PRESS_THRESHOLD)) held.add(name);
    });
    const pressed = new Set([...held].filter((b) => !this.previous.has(b)));
    this.previous = held;
    const repeated = new Set<PadButton>();
    for (const button of held) {
      let timer = pressed.has(button) ? 0 : (this.holdTimers.get(button) ?? REPEAT_DELAY) - dt;
      if (timer <= 0) {
        repeated.add(button);
        timer += pressed.has(button) ? REPEAT_DELAY : BUTTON_REPEAT_INTERVAL;
      }
      this.holdTimers.set(button, timer);
    }
    for (const button of this.holdTimers.keys()) if (!held.has(button)) this.holdTimers.delete(button);
    const leftStick = applyDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const rightStick = applyDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    const leftTrigger = pad.buttons[6]?.value ?? 0;
    const rightTrigger = pad.buttons[7]?.value ?? 0;
    const dpad = dpadVector(held);
    const aim = this.aimRepeat.update(stickDirection(rightStick), dt);
    const menu = this.menuRepeat.update(dpad ?? stickDirection(leftStick), dt);
    const active =
      held.size > 0 || leftStick[0] !== 0 || leftStick[1] !== 0 || rightStick[0] !== 0 || rightStick[1] !== 0 || leftTrigger > 0.1 || rightTrigger > 0.1;
    return { pressed, repeated, held, leftStick, rightStick, leftTrigger, rightTrigger, aim, menu, active };
  }
}

/** X button: 25% → 50% → 100% → 25%. */
export function cycleStrength(current: Strength): Strength {
  const i = STRENGTHS.indexOf(current);
  return STRENGTHS[(i + 1) % STRENGTHS.length]!;
}

/** D-pad left/right: one strength down or up, stopping at the ends. */
export function stepStrength(current: Strength, step: 1 | -1): Strength {
  const i = STRENGTHS.indexOf(current);
  return STRENGTHS[Math.min(STRENGTHS.length - 1, Math.max(0, i + step))]!;
}

/** D-pad up/down: the previous or next unit in shop order, wrapping. */
export function cycleUnit(current: UnitKind, step: 1 | -1): UnitKind {
  const i = UNIT_KINDS.indexOf(current);
  return UNIT_KINDS[(i + step + UNIT_KINDS.length) % UNIT_KINDS.length]!;
}

export interface Candidate {
  id: number;
  at: Vector;
}

/** Map targets more than this far off the pushed direction are ignored. */
export const AIM_CONE_DEGREES = 80;
/** Menus are grids: a tighter cone keeps "right" from jumping rows. */
export const MENU_CONE_DEGREES = 55;
/** How strongly being off-axis counts against a candidate, relative to distance. */
const ANGLE_PENALTY = 3;

/**
 * The candidate that best matches pushing `direction` from `origin`: nearest,
 * weighted by how far off-axis it lies. Works for map targets (world units)
 * and menu buttons (screen pixels) alike.
 */
export function pickInDirection(
  origin: Vector,
  direction: Vector,
  candidates: readonly Candidate[],
  exclude: number | null = null,
  coneDegrees = AIM_CONE_DEGREES,
): number | null {
  const length = Math.hypot(direction[0], direction[1]);
  if (length === 0) return null;
  const minCos = Math.cos((coneDegrees * Math.PI) / 180);
  const dx = direction[0] / length;
  const dy = direction[1] / length;
  let best: { id: number; score: number } | null = null;
  for (const candidate of candidates) {
    if (candidate.id === exclude) continue;
    const vx = candidate.at[0] - origin[0];
    const vy = candidate.at[1] - origin[1];
    const distance = Math.hypot(vx, vy);
    if (distance < 1e-6) continue;
    const cos = (vx * dx + vy * dy) / distance;
    if (cos < minCos) continue;
    const score = distance * (1 + ANGLE_PENALTY * (1 - cos));
    if (!best || score < best.score) best = { id: candidate.id, score };
  }
  return best?.id ?? null;
}

/** LB/RB: the previous/next candidate after `current`, ordered by distance from `origin`. */
export function cycleByDistance(origin: Vector, candidates: readonly Candidate[], current: number | null, step: 1 | -1): number | null {
  if (candidates.length === 0) return null;
  const ordered = [...candidates].sort(
    (a, b) => Math.hypot(a.at[0] - origin[0], a.at[1] - origin[1]) - Math.hypot(b.at[0] - origin[0], b.at[1] - origin[1]) || a.id - b.id,
  );
  const i = current === null ? -1 : ordered.findIndex((c) => c.id === current);
  if (i === -1) return (step === 1 ? ordered[0] : ordered[ordered.length - 1])!.id;
  return ordered[(i + step + ordered.length) % ordered.length]!.id;
}

/** A screen rectangle (a `DOMRect` fits). */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const boxCenter = (box: Box): Vector => [(box.left + box.right) / 2, (box.top + box.bottom) / 2];

/**
 * Menu focus: the nearest box lying straight across the pushed edge of `boxes[current]`
 * (its span overlaps ours, like a "beam"), so a left-aligned button under a wide card is
 * still "down". When nothing is in the beam, falls back to the nearest centre within the
 * menu cone; past that, focus stays put.
 */
export function pickBoxInDirection(boxes: readonly Box[], current: number, direction: Vector): number | null {
  const from = boxes[current];
  if (!from || (direction[0] === 0 && direction[1] === 0)) return null;
  const horizontal = Math.abs(direction[0]) >= Math.abs(direction[1]);
  const forward = (horizontal ? direction[0] : direction[1]) > 0;
  const along = (box: Box): [number, number] => (horizontal ? [box.left, box.right] : [box.top, box.bottom]);
  const across = (box: Box): [number, number] => (horizontal ? [box.top, box.bottom] : [box.left, box.right]);
  const [fromLo, fromHi] = along(from);
  const fromMid = (fromLo + fromHi) / 2;
  let best: { id: number; gap: number; offset: number } | null = null;
  for (const [id, box] of boxes.entries()) {
    if (id === current) continue;
    const [lo, hi] = along(box);
    // Must start beyond our middle (tight layouts overlap by a few pixels) and share our span.
    if (forward ? lo <= fromMid : hi >= fromMid) continue;
    const [a0, a1] = across(box);
    const [b0, b1] = across(from);
    if (Math.min(a1, b1) - Math.max(a0, b0) <= 0) continue;
    const gap = forward ? lo - fromHi : fromLo - hi;
    const offset = Math.abs((a0 + a1) / 2 - (b0 + b1) / 2);
    // Nearest across the edge first; among equals, the one most in line.
    if (!best || gap < best.gap - 0.5 || (gap <= best.gap + 0.5 && offset < best.offset)) best = { id, gap, offset };
  }
  if (best) return best.id;
  return pickInDirection(
    boxCenter(from),
    direction,
    boxes.map((box, id) => ({ id, at: boxCenter(box) })),
    current,
    MENU_CONE_DEGREES,
  );
}
