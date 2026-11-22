import type { Point } from "../game/game.ts";

/** A capture: the new flag floods outward from where the army landed. */
export interface Ripple {
  territory: number;
  center: Point;
  start: number;
  duration: number;
  /** Fill of the land before it changed hands; shrinks away as the flood spreads. */
  previousFill: string;
  color: string;
  maxRadius: number;
}

export interface Spark {
  at: Point;
  /** Screen-space offset and velocity, so bursts stay crisp at any zoom. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  age: number;
  color: string;
  size: number;
}

export interface FloatingText {
  text: string;
  at: Point;
  start: number;
  duration: number;
  color: string;
  size: number;
}

/** Short-lived visual flourishes layered over the map. */
export class Effects {
  ripples: Ripple[] = [];
  sparks: Spark[] = [];
  texts: FloatingText[] = [];
  shake = 0;

  clear(): void {
    this.ripples = [];
    this.sparks = [];
    this.texts = [];
    this.shake = 0;
  }

  addRipple(ripple: Ripple): void {
    this.ripples = this.ripples.filter((r) => r.territory !== ripple.territory);
    this.ripples.push(ripple);
  }

  burst(at: Point, colors: readonly string[], count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (0.35 + Math.random() * 0.65);
      this.sparks.push({
        at,
        x: 0,
        y: 0,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity - speed * 0.2,
        life: 0.6 + Math.random() * 0.6,
        age: 0,
        color: colors[i % colors.length]!,
        size: 1.5 + Math.random() * 2.5,
      });
    }
  }

  float(text: string, at: Point, color: string, time: number, size = 15): void {
    this.texts.push({ text, at, start: time, duration: 1.8, color, size });
  }

  update(dt: number, time: number): void {
    this.ripples = this.ripples.filter((r) => time - r.start < r.duration);
    this.texts = this.texts.filter((t) => time - t.start < t.duration);
    for (const s of this.sparks) {
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 120 * dt;
      s.vx *= 1 - 1.8 * dt;
    }
    this.sparks = this.sparks.filter((s) => s.age < s.life);
    this.shake = Math.max(0, this.shake - dt * 2.5);
  }

  get active(): boolean {
    return this.ripples.length > 0 || this.sparks.length > 0 || this.texts.length > 0 || this.shake > 0;
  }
}
