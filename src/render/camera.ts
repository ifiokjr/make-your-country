import type { Point } from "../game/game.ts";
import type { Bounds } from "../map/model.ts";

/** Exponential approach rate for eased camera moves (per second). */
const EASE_RATE = 7;
/** How quickly fling momentum dies away (per second). */
const FRICTION = 4.5;

/**
 * A 2D camera over the projected world. `x`/`y` is the world point at the
 * centre of the screen and `zoom` is CSS pixels per world unit. Direct
 * manipulation (drag, pinch) moves it immediately; buttons and fly-tos ease.
 */
export class Camera {
  x = 500;
  y = 250;
  zoom = 1;
  width = 1;
  height = 1;
  minZoom = 0.5;
  maxZoom = 80;

  private targetX = 500;
  private targetY = 250;
  private targetZoom = 1;
  private velocityX = 0;
  private velocityY = 0;
  private easing = false;

  constructor(private readonly world: Bounds) {}

  /** True while a fly-to or button move is still settling. */
  get isEasing(): boolean {
    return this.easing;
  }

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.minZoom = this.fitZoom(this.world) * 0.8;
    this.maxZoom = this.fitZoom(this.world) * 90;
    this.zoom = this.clampZoom(this.zoom);
    this.targetZoom = this.clampZoom(this.targetZoom);
  }

  /** Zoom that fits `bounds` inside the viewport with a margin. */
  fitZoom(bounds: Bounds, padding = 0.92): number {
    const w = Math.max(bounds.maxX - bounds.minX, 1e-3);
    const h = Math.max(bounds.maxY - bounds.minY, 1e-3);
    return Math.min(this.width / w, this.height / h) * padding;
  }

  flyTo(bounds: Bounds, options: { padding?: number; maxZoom?: number; immediate?: boolean } = {}): void {
    const zoom = Math.min(this.fitZoom(bounds, options.padding ?? 0.7), options.maxZoom ?? Infinity);
    this.flyToPoint([(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2], zoom, options.immediate ?? false);
  }

  flyToPoint(point: Point, zoom: number, immediate = false): void {
    this.targetX = point[0];
    this.targetY = point[1];
    this.targetZoom = this.clampZoom(zoom);
    this.velocityX = 0;
    this.velocityY = 0;
    this.easing = true;
    if (immediate) this.snap();
  }

  /** Pan by a screen-space delta. Immediate for drags, eased for buttons. */
  panBy(dx: number, dy: number, immediate: boolean): void {
    if (immediate) {
      this.x -= dx / this.zoom;
      this.y -= dy / this.zoom;
      this.clampCenter();
      this.targetX = this.x;
      this.targetY = this.y;
      this.easing = false;
      return;
    }
    const base = this.easing ? [this.targetX, this.targetY] : [this.x, this.y];
    this.targetX = base[0]! - dx / this.zoom;
    this.targetY = base[1]! - dy / this.zoom;
    this.targetZoom = this.easing ? this.targetZoom : this.zoom;
    this.easing = true;
  }

  /** Zoom by `factor` keeping the screen point (sx, sy) fixed. */
  zoomAt(factor: number, sx: number, sy: number, immediate: boolean): void {
    const fromZoom = immediate || !this.easing ? this.zoom : this.targetZoom;
    const centerX = immediate || !this.easing ? this.x : this.targetX;
    const centerY = immediate || !this.easing ? this.y : this.targetY;
    const zoom = this.clampZoom(fromZoom * factor);
    // World point under the cursor stays put.
    const wx = centerX + (sx - this.width / 2) / fromZoom;
    const wy = centerY + (sy - this.height / 2) / fromZoom;
    const nextX = wx - (sx - this.width / 2) / zoom;
    const nextY = wy - (sy - this.height / 2) / zoom;
    if (immediate) {
      this.zoom = zoom;
      this.x = nextX;
      this.y = nextY;
      this.clampCenter();
      this.targetX = this.x;
      this.targetY = this.y;
      this.targetZoom = this.zoom;
      this.easing = false;
    } else {
      this.targetZoom = zoom;
      this.targetX = nextX;
      this.targetY = nextY;
      this.easing = true;
    }
  }

  fling(vx: number, vy: number): void {
    this.velocityX = vx;
    this.velocityY = vy;
  }

  stop(): void {
    this.velocityX = 0;
    this.velocityY = 0;
    this.easing = false;
    this.targetX = this.x;
    this.targetY = this.y;
    this.targetZoom = this.zoom;
  }

  /** Advance easing and momentum. Returns whether the view changed. */
  update(dt: number): boolean {
    const before = [this.x, this.y, this.zoom];
    if (Math.abs(this.velocityX) + Math.abs(this.velocityY) > 2) {
      this.panBy(this.velocityX * dt, this.velocityY * dt, true);
      const decay = Math.exp(-FRICTION * dt);
      this.velocityX *= decay;
      this.velocityY *= decay;
    } else if (this.easing) {
      const t = 1 - Math.exp(-EASE_RATE * dt);
      // Ease zoom in log space so zooming feels uniform.
      this.zoom = Math.exp(Math.log(this.zoom) + (Math.log(this.targetZoom) - Math.log(this.zoom)) * t);
      this.x += (this.targetX - this.x) * t;
      this.y += (this.targetY - this.y) * t;
      this.clampCenter();
      const settled =
        Math.abs(this.targetX - this.x) * this.zoom < 0.3 &&
        Math.abs(this.targetY - this.y) * this.zoom < 0.3 &&
        Math.abs(this.targetZoom / this.zoom - 1) < 0.002;
      if (settled) this.snap();
    }
    return before[0] !== this.x || before[1] !== this.y || before[2] !== this.zoom;
  }

  screenToWorld(sx: number, sy: number): Point {
    return [this.x + (sx - this.width / 2) / this.zoom, this.y + (sy - this.height / 2) / this.zoom];
  }

  worldToScreen(wx: number, wy: number): Point {
    return [(wx - this.x) * this.zoom + this.width / 2, (wy - this.y) * this.zoom + this.height / 2];
  }

  private snap(): void {
    this.x = this.targetX;
    this.y = this.targetY;
    this.zoom = this.targetZoom;
    this.clampCenter();
    this.easing = false;
  }

  private clampZoom(zoom: number): number {
    return Math.min(this.maxZoom, Math.max(this.minZoom, zoom));
  }

  /** Keep some of the world on screen at all times. */
  private clampCenter(): void {
    const w = this.world;
    const marginX = this.width / 2 / this.zoom;
    const marginY = this.height / 2 / this.zoom;
    this.x = Math.min(w.maxX + marginX * 0.4, Math.max(w.minX - marginX * 0.4, this.x));
    this.y = Math.min(w.maxY + marginY * 0.4, Math.max(w.minY - marginY * 0.4, this.y));
  }
}
