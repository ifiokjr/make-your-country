import { NEUTRAL, type Army, type GameState, type Point } from "../game/game.ts";
import { empireName, flagKeyOf } from "../game/empires.ts";
import type { World } from "../game/world.ts";
import { distanceToShape, meshLines, shapeContains, unionBounds, type Bounds, type MapModel } from "../map/model.ts";
import type { Camera } from "./camera.ts";
import { Effects } from "./effects.ts";
import type { FlagLibrary } from "./flags.ts";

const INK = "#14202a";
const GOLD = "#f4c15d";
const LAND_TONES = ["#efe3c6", "#eadab7", "#e5d4ad", "#efdcbc", "#e7dcc1", "#ecd5b1", "#e2d6b8"];
const UNCLAIMED_FILL = "#c9c2b3";
/** Territories smaller than this on screen (CSS px) get a tappable marker. */
const MARKER_THRESHOLD = 5;
const MARKER_RADIUS = 3.6;
/** Quiet micro-state markers fade in between these zooms, relative to the whole-world view. */
const MARKER_FADE_START = 1.6;
const MARKER_FADE_END = 3.2;
/** Cities fade in as you zoom, relative to the whole-world view: capitals first, then the rest, then names. */
const CAPITAL_FADE: readonly [number, number] = [1.15, 1.9];
const CITY_FADE: readonly [number, number] = [1.9, 3];
const CITY_LABEL_FADE: readonly [number, number] = [4.4, 6.2];
/** Largest on-screen radius (CSS px) of the gold capture ring. */
const RIPPLE_RING_MAX = 140;
/** World units (≈40 km each) a territory may sit from an empire's heartland and still share its flag. */
const CLUSTER_REACH = 520;
const DISPLAY_FONT = '"Fraunces Variable", "Iowan Old Style", Georgia, serif';
const UI_FONT = '"Bricolage Grotesque Variable", "Avenir Next", system-ui, sans-serif';

export interface RenderInput {
  state: GameState;
  time: number;
  /** Territory the player has targeted. */
  selected: number | null;
  /** Territory previewed in the country picker. */
  highlight: number | null;
  /** Territories the player can attack, outlined on the map. */
  reachable: ReadonlySet<number> | null;
  /** Game over: the winner's flag floods the whole world from `center`. */
  finale: Finale | null;
}

export interface Finale {
  empire: number;
  center: Point;
  start: number;
}

/** Seconds for the winner's flag to wash over every continent. */
export const FINALE_SECONDS = 2.6;

interface EmpireVisual {
  path: Path2D;
  flagBounds: Bounds;
  label: Point;
  color: string;
}

function hash(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

function pathFromLines(lines: readonly Float32Array[], closed: boolean): Path2D {
  const path = new Path2D();
  for (const line of lines) {
    if (line.length < 4) continue;
    path.moveTo(line[0]!, line[1]!);
    for (let i = 2; i < line.length; i += 2) path.lineTo(line[i]!, line[i + 1]!);
    if (closed) path.closePath();
  }
  return path;
}

/** A five-pointed star centred on (x, y), point up. */
function starPath(ctx: CanvasRenderingContext2D, x: number, y: number, outer: number, inner: number): void {
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    if (i === 0) ctx.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
    else ctx.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
  }
  ctx.closePath();
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function makePattern(size: number, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  paint(ctx);
  return canvas;
}

/** Fine paper grain laid over land. */
function paperTile(): HTMLCanvasElement {
  return makePattern(160, (ctx) => {
    for (let i = 0; i < 2600; i++) {
      const light = Math.random() < 0.5;
      ctx.fillStyle = light ? `rgba(255,250,235,${Math.random() * 0.16})` : `rgba(70,45,20,${Math.random() * 0.12})`;
      ctx.fillRect(Math.random() * 160, Math.random() * 160, 1 + Math.random(), 1 + Math.random());
    }
    ctx.strokeStyle = "rgba(90,60,30,0.05)";
    for (let i = 0; i < 28; i++) {
      ctx.beginPath();
      const x = Math.random() * 160;
      const y = Math.random() * 160;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 10, y + Math.random() * 6 - 3, x + 18 + Math.random() * 12, y + Math.random() * 8 - 4);
      ctx.stroke();
    }
  });
}

/** Engraved wave strokes, like an old sea chart. */
function waveTile(): HTMLCanvasElement {
  return makePattern(220, (ctx) => {
    ctx.lineCap = "round";
    for (let row = 0; row < 11; row++) {
      for (let col = 0; col < 4; col++) {
        const x = col * 58 + (row % 2) * 29 + Math.random() * 8;
        const y = row * 20 + 8 + Math.random() * 4;
        ctx.strokeStyle = `rgba(170,230,235,${0.09 + Math.random() * 0.1})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 7, y - 4, x + 14, y);
        ctx.quadraticCurveTo(x + 21, y + 4, x + 28, y);
        ctx.stroke();
      }
    }
  });
}

function hatchTile(): HTMLCanvasElement {
  return makePattern(12, (ctx) => {
    ctx.fillStyle = UNCLAIMED_FILL;
    ctx.fillRect(0, 0, 12, 12);
    ctx.strokeStyle = "rgba(60,55,50,0.28)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-3, 15);
    ctx.lineTo(15, -3);
    ctx.moveTo(-3, 3);
    ctx.lineTo(3, -3);
    ctx.moveTo(9, 15);
    ctx.lineTo(15, 9);
    ctx.stroke();
  });
}

function starTile(): HTMLCanvasElement {
  return makePattern(256, (ctx) => {
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = `rgba(220,235,255,${0.08 + Math.random() * 0.35})`;
      const r = Math.random() < 0.9 ? 0.6 : 1.2;
      ctx.beginPath();
      ctx.arc(Math.random() * 256, Math.random() * 256, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/**
 * Draws the map. Static-ish content (land, flags, borders, labels) is cached
 * in an offscreen layer that is only re-rendered when the camera or ownership
 * changes; ocean, armies and effects are drawn every frame on top.
 */
export class MapRenderer {
  readonly effects = new Effects();

  private readonly ctx: CanvasRenderingContext2D;
  private readonly layer = document.createElement("canvas");
  private readonly layerCtx: CanvasRenderingContext2D;
  private readonly territoryPaths: Path2D[];
  private readonly landPath = new Path2D();
  private readonly coastPath: Path2D;
  private readonly graticulePath: Path2D;
  private readonly spherePath: Path2D;
  private readonly paper: CanvasPattern;
  private readonly waves: CanvasPattern;
  private readonly hatch: CanvasPattern;
  private readonly stars: CanvasPattern;

  private width = 1;
  private height = 1;
  private dpr = 1;

  private ownerSnapshot = new Int16Array(0);
  private lastState: GameState | null = null;
  private empireVisuals = new Map<number, EmpireVisual>();
  private empireEdges = new Path2D();
  private plainBorders = new Path2D();
  private innerBorders = new Path2D();

  private layerDirty = true;
  private layerCamera = { x: 0, y: 0, zoom: 1 };
  private layerRenderedAt = -Infinity;
  private layerCost = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly model: MapModel,
    private readonly world: World,
    private readonly flags: FlagLibrary,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false });
    const layerCtx = this.layer.getContext("2d");
    if (!ctx || !layerCtx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.layerCtx = layerCtx;

    this.territoryPaths = model.shapes.map((shape) => {
      const path = new Path2D();
      for (const polygon of shape.polygons) {
        for (const ring of polygon.rings) {
          path.moveTo(ring[0]!, ring[1]!);
          for (let i = 2; i < ring.length; i += 2) path.lineTo(ring[i]!, ring[i + 1]!);
          path.closePath();
        }
      }
      this.landPath.addPath(path);
      return path;
    });
    this.coastPath = pathFromLines(meshLines(model, (a, b) => a === b), false);
    this.graticulePath = pathFromLines(model.graticule, false);
    this.spherePath = pathFromLines([model.sphere], true);

    const pattern = (tile: HTMLCanvasElement): CanvasPattern => {
      const p = ctx.createPattern(tile, "repeat");
      if (!p) throw new Error("Canvas patterns unavailable");
      return p;
    };
    this.paper = pattern(paperTile());
    this.waves = pattern(waveTile());
    this.hatch = pattern(hatchTile());
    this.stars = pattern(starTile());
  }

  resize(width: number, height: number, dpr: number): void {
    // Embedded views can report a 0×0 viewport before layout; canvases must stay drawable.
    width = Math.max(1, width);
    height = Math.max(1, height);
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    for (const c of [this.canvas, this.layer]) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    }
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.layerDirty = true;
  }

  /** Force the cached layer to redraw (fonts or flags arrived). */
  invalidate(): void {
    this.layerDirty = true;
  }

  isFlagged(state: GameState, empire: number): boolean {
    const e = state.empires[empire];
    return !!e && e.alive && (e.isPlayer || e.territories.length >= 2);
  }

  /** Signature colour of an empire's flag (hash-based until the flag loads). */
  empireColor(state: GameState, empire: number): string {
    if (empire === NEUTRAL) return UNCLAIMED_FILL;
    const code = flagKeyOf(state, empire);
    const art = code ? this.flags.get(code) : null;
    return art ? art.color : `hsl(${hash(empire) % 360} 30% 52%)`;
  }

  /** What a territory currently looks like at a glance (for capture ripples and markers). */
  territoryFill(state: GameState, territory: number): string {
    const owner = state.owner[territory]!;
    if (owner === NEUTRAL) return UNCLAIMED_FILL;
    if (this.isFlagged(state, owner)) return this.empireColor(state, owner);
    return LAND_TONES[hash(territory) % LAND_TONES.length]!;
  }

  territoryPath(index: number): Path2D {
    return this.territoryPaths[index]!;
  }

  /**
   * Find the territory under a screen point: tiny-country markers first, then
   * exact land, then the nearest small island within a finger's reach.
   */
  hitTest(camera: Camera, sx: number, sy: number): number | null {
    let best: number | null = null;
    let bestDistance = 22;
    this.model.shapes.forEach((shape, index) => {
      if (this.screenSize(shape.coreBounds, camera) >= MARKER_THRESHOLD) return;
      const [mx, my] = camera.worldToScreen(shape.label[0], shape.label[1]);
      const d = Math.hypot(mx - sx, my - sy);
      if (d < bestDistance) {
        bestDistance = d;
        best = index;
      }
    });
    if (best !== null) return best;

    const [wx, wy] = camera.screenToWorld(sx, sy);
    let containing: number | null = null;
    let containingArea = Infinity;
    this.model.shapes.forEach((shape, index) => {
      if (shape.area < containingArea && shapeContains(shape, wx, wy)) {
        containing = index;
        containingArea = shape.area;
      }
    });
    if (containing !== null) return containing;

    const slop = 16 / camera.zoom;
    let nearest: number | null = null;
    let nearestDistance = slop;
    this.model.shapes.forEach((shape, index) => {
      const b = shape.bounds;
      if (wx < b.minX - slop || wx > b.maxX + slop || wy < b.minY - slop || wy > b.maxY + slop) return;
      const d = distanceToShape(shape, wx, wy);
      if (d < nearestDistance) {
        nearestDistance = d;
        nearest = index;
      }
    });
    return nearest;
  }

  /**
   * The empire's main body: its largest land plus everything within reach of
   * it. Far-flung islands (and land across the antimeridian) are left out so
   * the stretched flag and title sit on the heartland instead of mid-ocean.
   */
  empireCluster(state: GameState, empire: number): { bounds: Bounds; label: Point } | null {
    const e = state.empires[empire];
    if (!e || e.territories.length === 0) return null;
    const shapes = e.territories.map((t) => this.model.shapes[t]!).sort((a, b) => b.area - a.area);
    const main = shapes[0]!;
    const mx = (main.coreBounds.minX + main.coreBounds.maxX) / 2;
    const my = (main.coreBounds.minY + main.coreBounds.maxY) / 2;
    let bounds = main.coreBounds;
    let lx = 0;
    let ly = 0;
    let weight = 0;
    for (const shape of shapes) {
      const b = shape.coreBounds;
      if (Math.hypot((b.minX + b.maxX) / 2 - mx, (b.minY + b.maxY) / 2 - my) > CLUSTER_REACH) continue;
      bounds = unionBounds(bounds, b);
      const w = Math.sqrt(shape.area);
      lx += shape.label[0] * w;
      ly += shape.label[1] * w;
      weight += w;
    }
    return { bounds, label: [lx / weight, ly / weight] };
  }

  draw(input: RenderInput, camera: Camera, dt: number): void {
    this.effects.update(dt, input.time);
    this.syncOwnership(input.state);

    const cameraMoved =
      camera.x !== this.layerCamera.x || camera.y !== this.layerCamera.y || camera.zoom !== this.layerCamera.zoom;
    const now = performance.now();
    // On slow devices, keep re-using the last layer (transformed) while the camera moves.
    const throttle = this.layerCost > 9 ? Math.min(140, this.layerCost * 4) : 0;
    if (this.layerDirty || (cameraMoved && now - this.layerRenderedAt >= throttle)) {
      const started = performance.now();
      this.renderLayer(input, camera);
      this.layerCost = this.layerCost * 0.7 + (performance.now() - started) * 0.3;
      this.layerRenderedAt = now;
      this.layerDirty = false;
      this.layerCamera = { x: camera.x, y: camera.y, zoom: camera.zoom };
    }

    const ctx = this.ctx;
    const shakeX = this.effects.shake > 0 ? (Math.random() - 0.5) * 6 * this.effects.shake : 0;
    const shakeY = this.effects.shake > 0 ? (Math.random() - 0.5) * 6 * this.effects.shake : 0;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, shakeX * this.dpr, shakeY * this.dpr);
    this.drawSea(camera, input.time);

    // Blit the cached layer, adjusted for any camera movement since it was drawn.
    const k = camera.zoom / this.layerCamera.zoom;
    const ox = this.width / 2 - (k * this.width) / 2 + (this.layerCamera.x - camera.x) * camera.zoom;
    const oy = this.height / 2 - (k * this.height) / 2 + (this.layerCamera.y - camera.y) * camera.zoom;
    ctx.drawImage(this.layer, ox, oy, this.width * k, this.height * k);

    this.drawRipples(input, camera, shakeX, shakeY);
    this.drawCities(input, camera);
    this.drawMarkers(input, camera);
    this.drawFocus(input, camera, shakeX, shakeY);
    this.drawArmies(input, camera);
    this.drawSparksAndTexts(input, camera);
    if (input.finale) this.drawFinale(input.state, input.finale, input.time, camera);
  }

  /** The end-of-game flourish: one flag, stretched over all the world's land, spreading out from the winner. */
  private drawFinale(state: GameState, finale: Finale, time: number, camera: Camera): void {
    const code = flagKeyOf(state, finale.empire);
    const art = code ? this.flags.get(code) : null;
    const land = this.model.landBounds;
    const [cx, cy] = finale.center;
    const reach = Math.max(...[land.minX, land.maxX].flatMap((x) => [land.minY, land.maxY].map((y) => Math.hypot(x - cx, y - cy))));
    const t = Math.min(1, Math.max(0, (time - finale.start) / FINALE_SECONDS));
    const radius = reach * (1 - (1 - t) ** 3);
    if (radius <= 0) return;
    const ctx = this.ctx;
    const px = 1 / camera.zoom;
    ctx.save();
    this.worldTransform(ctx, camera);
    ctx.clip(this.landPath);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalAlpha = 0.9;
    if (art) ctx.drawImage(art.image, land.minX, land.minY, land.maxX - land.minX, land.maxY - land.minY);
    else {
      ctx.fillStyle = this.empireColor(state, finale.empire);
      ctx.fillRect(land.minX, land.minY, land.maxX - land.minX, land.maxY - land.minY);
    }
    ctx.restore();
    if (t >= 1) return;
    ctx.save();
    this.worldTransform(ctx, camera);
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 4 * px;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private worldTransform(ctx: CanvasRenderingContext2D, camera: Camera, shakeX = 0, shakeY = 0): void {
    const z = camera.zoom * this.dpr;
    ctx.setTransform(z, 0, 0, z, (this.width / 2 - camera.x * camera.zoom + shakeX) * this.dpr, (this.height / 2 - camera.y * camera.zoom + shakeY) * this.dpr);
  }

  private screenSize(bounds: Bounds, camera: Camera): number {
    return Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * camera.zoom;
  }

  /** Rebuild empire paths and border meshes whenever any territory changes hands. */
  private syncOwnership(state: GameState): void {
    const owner = state.owner;
    let changed = state !== this.lastState || owner.length !== this.ownerSnapshot.length;
    if (!changed) {
      for (let i = 0; i < owner.length; i++) {
        if (owner[i] !== this.ownerSnapshot[i]) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    this.lastState = state;
    this.ownerSnapshot = Int16Array.from(owner);
    this.layerDirty = true;

    const visuals = new Map<number, EmpireVisual>();
    for (const empire of state.empires) {
      if (!empire || !this.isFlagged(state, empire.index)) continue;
      const path = new Path2D();
      for (const t of empire.territories) path.addPath(this.territoryPaths[t]!);
      const cluster = this.empireCluster(state, empire.index)!;
      visuals.set(empire.index, {
        path,
        flagBounds: cluster.bounds,
        label: cluster.label,
        color: this.empireColor(state, empire.index),
      });
    }
    this.empireVisuals = visuals;

    const flagged = (t: number): boolean => t >= 0 && visuals.has(owner[t]!);
    this.empireEdges = pathFromLines(meshLines(this.model, (a, b) => a !== b && owner[a] !== owner[b] && (flagged(a) || flagged(b))), false);
    this.plainBorders = pathFromLines(meshLines(this.model, (a, b) => a !== b && owner[a] !== owner[b] && !flagged(a) && !flagged(b)), false);
    this.innerBorders = pathFromLines(meshLines(this.model, (a, b) => a !== b && owner[a] === owner[b]), false);
  }

  private drawSea(camera: Camera, time: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const space = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, Math.max(w, h) * 0.8);
    space.addColorStop(0, "#0d1b28");
    space.addColorStop(1, "#05090f");
    ctx.fillStyle = space;
    ctx.fillRect(-10, -10, w + 20, h + 20);
    this.stars.setTransform(new DOMMatrix().translate(-camera.x * camera.zoom * 0.08, -camera.y * camera.zoom * 0.08));
    ctx.fillStyle = this.stars;
    ctx.fillRect(-10, -10, w + 20, h + 20);

    ctx.save();
    this.worldTransform(ctx, camera);
    // Soft atmospheric glow around the globe's edge (layered strokes; shadowBlur is too slow here).
    const px = 1 / camera.zoom;
    for (const [width, alpha] of [[34, 0.035], [18, 0.06], [7, 0.1]] as const) {
      ctx.strokeStyle = `rgba(110,200,220,${alpha})`;
      ctx.lineWidth = width * px;
      ctx.stroke(this.spherePath);
    }
    ctx.clip(this.spherePath);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const [gx0, gy0] = camera.worldToScreen(this.model.landBounds.minX, this.model.landBounds.minY);
    const [gx1, gy1] = camera.worldToScreen(this.model.landBounds.maxX, this.model.landBounds.maxY);
    const ocean = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
    ocean.addColorStop(0, "#0f4a5c");
    ocean.addColorStop(0.5, "#0b3a4f");
    ocean.addColorStop(1, "#0a2c41");
    ctx.fillStyle = ocean;
    ctx.fillRect(0, 0, w, h);

    // Two drifting wave layers, anchored to the map so they pan with it.
    const anchorX = -camera.x * camera.zoom;
    const anchorY = -camera.y * camera.zoom;
    const scale = Math.min(1.6, Math.max(0.7, Math.sqrt(camera.zoom / 1.2)));
    this.waves.setTransform(new DOMMatrix().translate(anchorX + time * 6, anchorY + Math.sin(time * 0.5) * 3).scale(scale));
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = this.waves;
    ctx.fillRect(0, 0, w, h);
    this.waves.setTransform(new DOMMatrix().translate(anchorX - time * 4 + 110, anchorY + 9 + Math.cos(time * 0.4) * 3).scale(scale * 1.37));
    ctx.globalAlpha = 0.45;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private renderLayer(input: RenderInput, camera: Camera): void {
    const { state } = input;
    const ctx = this.layerCtx;
    const px = 1 / camera.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.layer.width, this.layer.height);
    this.worldTransform(ctx, camera);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    ctx.strokeStyle = "rgba(170,225,235,0.08)";
    ctx.lineWidth = px;
    ctx.stroke(this.graticulePath);

    // Shallow water halo and a soft drop shadow lift the land off the sea.
    ctx.strokeStyle = "rgba(120,215,220,0.09)";
    ctx.lineWidth = 12 * px;
    ctx.stroke(this.landPath);
    ctx.strokeStyle = "rgba(150,230,230,0.16)";
    ctx.lineWidth = 5 * px;
    ctx.stroke(this.landPath);
    ctx.save();
    ctx.translate(0.6 * px, 2.4 * px);
    ctx.fillStyle = "rgba(2,10,18,0.55)";
    ctx.fill(this.landPath);
    ctx.restore();

    // Independent land: parchment tones; unclaimed land: hatched.
    this.model.shapes.forEach((_, index) => {
      const owner = state.owner[index]!;
      if (owner !== NEUTRAL && this.empireVisuals.has(owner)) return;
      ctx.fillStyle = owner === NEUTRAL ? this.hatch : LAND_TONES[hash(index) % LAND_TONES.length]!;
      if (owner === NEUTRAL) this.hatch.setTransform(new DOMMatrix().scale(px));
      ctx.fill(this.territoryPaths[index]!);
    });

    // The twist: each empire is one giant flag stretched over its land.
    for (const [index, visual] of this.empireVisuals) {
      const code = flagKeyOf(state, index);
      const art = code ? this.flags.get(code) : null;
      visual.color = art?.color ?? visual.color;
      ctx.fillStyle = visual.color;
      ctx.fill(visual.path);
      if (!art) continue;
      const b = visual.flagBounds;
      ctx.save();
      ctx.clip(visual.path);
      ctx.drawImage(art.image, b.minX, b.minY, Math.max(b.maxX - b.minX, px), Math.max(b.maxY - b.minY, px));
      ctx.restore();
    }

    // Paper grain over all land, in screen space so it stays crisp.
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = this.paper;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.restore();

    this.worldTransform(ctx, camera);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash([3 * px, 3 * px]);
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 0.8 * px;
    ctx.stroke(this.innerBorders);
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(70,52,34,0.55)";
    ctx.lineWidth = 0.8 * px;
    ctx.stroke(this.plainBorders);
    ctx.strokeStyle = "rgba(14,24,32,0.8)";
    ctx.lineWidth = 1 * px;
    ctx.stroke(this.coastPath);
    ctx.strokeStyle = "rgba(10,16,22,0.35)";
    ctx.lineWidth = 5 * px;
    ctx.stroke(this.empireEdges);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8 * px;
    ctx.stroke(this.empireEdges);

    if (input.reachable) {
      // Attackable lands: a warm wash plus a marching amber outline.
      ctx.fillStyle = "rgba(255,176,46,0.17)";
      for (const t of input.reachable) ctx.fill(this.territoryPaths[t]!);
      ctx.setLineDash([5 * px, 3.5 * px]);
      ctx.lineWidth = 1.8 * px;
      ctx.strokeStyle = "rgba(176,104,8,0.95)";
      for (const t of input.reachable) ctx.stroke(this.territoryPaths[t]!);
      ctx.setLineDash([]);
    }

    this.drawLabels(ctx, state, camera);
  }

  private drawLabels(ctx: CanvasRenderingContext2D, state: GameState, camera: Camera): void {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const placed: Array<[number, number, number, number]> = [];
    const fits = (x: number, y: number, w: number, h: number): boolean => {
      if (x + w / 2 < 0 || x - w / 2 > this.width || y + h / 2 < 0 || y - h / 2 > this.height) return false;
      for (const [px, py, pw, ph] of placed) {
        if (Math.abs(px - x) < (pw + w) / 2 && Math.abs(py - y) < (ph + h) / 2) return false;
      }
      placed.push([x, y, w, h]);
      return true;
    };

    // Empire titles first: they are the headline.
    const empires = [...this.empireVisuals.keys()]
      .map((index) => state.empires[index]!)
      .filter((e) => e.territories.length >= 2)
      .sort((a, b) => b.areaKm2 - a.areaKm2);
    for (const empire of empires) {
      const visual = this.empireVisuals.get(empire.index)!;
      const b = visual.flagBounds;
      const span = (b.maxX - b.minX) * camera.zoom;
      const alpha = smoothstep(70, 130, span) * (1 - smoothstep(1100, 1700, span));
      if (alpha <= 0.02) continue;
      const title = empireName(state, empire.index).toUpperCase();
      let size = Math.min(22, Math.max(10, span / 20));
      ctx.font = `italic 700 ${size}px ${DISPLAY_FONT}`;
      ctx.letterSpacing = `${size * 0.08}px`;
      let width = ctx.measureText(title).width;
      // Shrink long titles to fit their land; drop them if they cannot.
      if (width > span * 1.05) {
        size = (size * span * 1.05) / width;
        if (size < 9) continue;
        ctx.font = `italic 700 ${size}px ${DISPLAY_FONT}`;
        ctx.letterSpacing = `${size * 0.08}px`;
        width = ctx.measureText(title).width;
      }
      const [x, y] = camera.worldToScreen(visual.label[0], visual.label[1]);
      if (!fits(x, y, width + 8, size * 1.3)) continue;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = "rgba(8,14,20,0.85)";
      ctx.lineWidth = Math.max(3, size * 0.28);
      ctx.strokeText(title, x, y);
      ctx.fillStyle = "#fff8e8";
      ctx.fillText(title, x, y);
    }
    ctx.letterSpacing = "0px";

    // Country names fade in as you zoom.
    const order = this.model.shapes.map((shape, index) => ({ shape, index })).sort((a, b) => b.shape.area - a.shape.area);
    for (const { shape, index } of order) {
      const b = shape.coreBounds;
      const span = (b.maxX - b.minX) * camera.zoom;
      const alpha = smoothstep(42, 90, span);
      if (alpha <= 0.02) continue;
      const territory = this.world.territories[index]!;
      const size = Math.min(19, Math.max(10, Math.sqrt(span) * 1.05));
      const [x, y] = camera.worldToScreen(shape.label[0], shape.label[1]);
      ctx.font = `600 ${size}px ${UI_FONT}`;
      const width = ctx.measureText(territory.name).width;
      if (!fits(x, y, width + 6, size * 1.2)) continue;
      const onFlag = this.empireVisuals.has(state.owner[index]!);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = onFlag ? "rgba(8,14,20,0.8)" : "rgba(246,236,212,0.9)";
      ctx.strokeText(territory.name, x, y);
      ctx.fillStyle = onFlag ? "#fffaf0" : "#2a2118";
      ctx.fillText(territory.name, x, y);
    }
    ctx.globalAlpha = 1;
  }

  private drawRipples(input: RenderInput, camera: Camera, shakeX: number, shakeY: number): void {
    const ctx = this.ctx;
    for (const ripple of this.effects.ripples) {
      const t = Math.min(1, Math.max(0, (input.time - ripple.start) / ripple.duration));
      const eased = 1 - (1 - t) ** 3;
      const radius = ripple.maxRadius * eased;
      const path = this.territoryPaths[ripple.territory]!;
      const b = this.model.shapes[ripple.territory]!.bounds;
      ctx.save();
      this.worldTransform(ctx, camera, shakeX, shakeY);
      ctx.clip(path);
      // Old colours retreat outside the flood front.
      const mask = new Path2D();
      mask.rect(b.minX - 1, b.minY - 1, b.maxX - b.minX + 2, b.maxY - b.minY + 2);
      mask.arc(ripple.center[0], ripple.center[1], Math.max(radius, 0.0001), 0, Math.PI * 2);
      ctx.fillStyle = ripple.previousFill;
      ctx.fill(mask, "evenodd");
      ctx.restore();

      ctx.save();
      this.worldTransform(ctx, camera, shakeX, shakeY);
      const px = 1 / camera.zoom;
      // The flood fills the whole territory, but the ring stays a local flourish.
      const ring = Math.min(radius, RIPPLE_RING_MAX * px);
      ctx.globalAlpha = (1 - t) * 0.9;
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 3 * px;
      ctx.shadowColor = GOLD;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(ripple.center[0], ripple.center[1], ring, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = (1 - t) * 0.5;
      ctx.strokeStyle = ripple.color;
      ctx.lineWidth = 6 * px;
      ctx.beginPath();
      ctx.arc(ripple.center[0], ripple.center[1], ring * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Cities in their owner's colour: dots, stars for capitals, and names once
   * zoomed in. Micro-states show their marker instead.
   */
  private drawCities(input: RenderInput, camera: Camera): void {
    const { state } = input;
    const relativeZoom = camera.zoom / camera.fitZoom(this.model.landBounds);
    const capitalAlpha = smoothstep(CAPITAL_FADE[0], CAPITAL_FADE[1], relativeZoom);
    if (capitalAlpha <= 0.02) return;
    const cityAlpha = smoothstep(CITY_FADE[0], CITY_FADE[1], relativeZoom);
    const labelAlpha = smoothstep(CITY_LABEL_FADE[0], CITY_LABEL_FADE[1], relativeZoom);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineJoin = "round";
    ctx.font = `600 11px ${UI_FONT}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const labels: Array<{ x: number; y: number; name: string; alpha: number; capital: boolean }> = [];
    this.model.shapes.forEach((shape, index) => {
      if (shape.cities.length === 0 || this.screenSize(shape.coreBounds, camera) < MARKER_THRESHOLD) return;
      const b = shape.bounds;
      const [x0, y0] = camera.worldToScreen(b.minX, b.minY);
      const [x1, y1] = camera.worldToScreen(b.maxX, b.maxY);
      if (x1 < -20 || y1 < -20 || x0 > this.width + 20 || y0 > this.height + 20) return;
      const owner = state.owner[index]!;
      const color = owner === NEUTRAL ? UNCLAIMED_FILL : this.empireColor(state, owner);
      const cities = this.world.territories[index]!.cities;
      shape.cities.forEach(([wx, wy], i) => {
        const capital = cities[i]!.isCapital;
        const alpha = capital ? capitalAlpha : cityAlpha;
        if (alpha <= 0.02) return;
        const [x, y] = camera.worldToScreen(wx, wy);
        if (x < -10 || y < -10 || x > this.width + 10 || y > this.height + 10) return;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        if (capital) starPath(ctx, x, y, 5.4, 2.4);
        else ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = capital ? 1.6 : 1.3;
        ctx.strokeStyle = "rgba(10,16,22,0.9)";
        ctx.stroke();
        if (labelAlpha > 0.02) labels.push({ x, y, name: cities[i]!.name, alpha: alpha * labelAlpha, capital });
      });
    });
    // Names last, capitals first, skipping any that would collide.
    const placed: Array<[number, number, number, number]> = [];
    labels.sort((a, b) => Number(b.capital) - Number(a.capital));
    for (const label of labels) {
      ctx.font = `${label.capital ? 700 : 600} 11px ${UI_FONT}`;
      const w = ctx.measureText(label.name).width;
      const box: [number, number, number, number] = [label.x + 6, label.y - 7, w, 14];
      if (placed.some(([x, y, bw, bh]) => box[0] < x + bw && x < box[0] + box[2] && box[1] < y + bh && y < box[1] + box[3])) continue;
      placed.push(box);
      ctx.globalAlpha = label.alpha;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(8,14,20,0.78)";
      ctx.strokeText(label.name, label.x + 7, label.y);
      ctx.fillStyle = "#fff8e8";
      ctx.fillText(label.name, label.x + 7, label.y);
    }
    ctx.restore();
  }

  private drawMarkers(input: RenderInput, camera: Camera): void {
    const ctx = this.ctx;
    const { state } = input;
    // Zoom relative to "whole world" framing; markers of quiet, independent micro-states
    // fade in only once the player zooms toward a region, so the world view stays clean.
    const relativeZoom = camera.zoom / camera.fitZoom(this.model.landBounds);
    const quietAlpha = Math.min(1, Math.max(0, (relativeZoom - MARKER_FADE_START) / (MARKER_FADE_END - MARKER_FADE_START)));
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.model.shapes.forEach((shape, index) => {
      if (this.screenSize(shape.coreBounds, camera) >= MARKER_THRESHOLD) return;
      const [x, y] = camera.worldToScreen(shape.label[0], shape.label[1]);
      if (x < -10 || y < -10 || x > this.width + 10 || y > this.height + 10) return;
      const owner = state.owner[index]!;
      const reachable = input.reachable?.has(index) ?? false;
      const mine = state.player !== null && owner === state.player;
      // Land held by a growing empire (or taken from its founder) always shows, in the owner's colour.
      const imperial = owner !== NEUTRAL && (owner !== index || this.isFlagged(state, owner));
      const alpha = reachable || mine || imperial ? 1 : quietAlpha;
      if (alpha <= 0.02) return;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(x, y, (mine ? MARKER_RADIUS + 1 : MARKER_RADIUS) * (0.6 + 0.4 * alpha), 0, Math.PI * 2);
      ctx.fillStyle = this.territoryFill(state, index);
      ctx.fill();
      ctx.lineWidth = reachable ? 2 : 1.4;
      ctx.strokeStyle = reachable ? GOLD : mine ? "#fff" : "rgba(14,22,30,0.85)";
      ctx.stroke();
    });
    ctx.restore();
  }

  private drawFocus(input: RenderInput, camera: Camera, shakeX: number, shakeY: number): void {
    const ctx = this.ctx;
    const pulse = 0.5 + 0.5 * Math.sin(input.time * 5);
    const focus = (index: number, color: string): void => {
      const shape = this.model.shapes[index]!;
      if (this.screenSize(shape.coreBounds, camera) < MARKER_THRESHOLD) {
        const [x, y] = camera.worldToScreen(shape.label[0], shape.label[1]);
        ctx.save();
        ctx.setTransform(this.dpr, 0, 0, this.dpr, shakeX * this.dpr, shakeY * this.dpr);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(x, y, MARKER_RADIUS + 5 + pulse * 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        return;
      }
      ctx.save();
      this.worldTransform(ctx, camera, shakeX, shakeY);
      const px = 1 / camera.zoom;
      ctx.lineJoin = "round";
      const path = this.territoryPaths[index]!;
      ctx.fillStyle = `rgba(255,214,120,${0.16 + pulse * 0.14})`;
      ctx.fill(path);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = (12 + pulse * 6) * px;
      ctx.stroke(path);
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 6 * px;
      ctx.stroke(path);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.2 * px;
      ctx.stroke(path);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 * px;
      ctx.stroke(path);
      ctx.restore();
    };
    if (input.highlight !== null) focus(input.highlight, "#fff4d6");
    if (input.selected !== null) focus(input.selected, GOLD);
  }

  private drawArmies(input: RenderInput, camera: Camera): void {
    const ctx = this.ctx;
    const { state, time } = input;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const army of state.armies) this.drawArmy(ctx, army, state, camera, time);
    ctx.restore();
  }

  private drawArmy(ctx: CanvasRenderingContext2D, army: Army, state: GameState, camera: Camera, time: number): void {
    const [x0, y0] = camera.worldToScreen(army.route.from[0], army.route.from[1]);
    const [x1, y1] = camera.worldToScreen(army.route.to[0], army.route.to[1]);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const length = Math.hypot(dx, dy);
    // Arc the route upwards (in screen space) like a thrown banner.
    const cx = (x0 + x1) / 2 - (dy / (length || 1)) * length * 0.22 * Math.sign(dx || 1);
    const cy = (y0 + y1) / 2 - Math.abs(dx / (length || 1)) * length * 0.22;
    const at = (t: number): Point => {
      const u = 1 - t;
      return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
    };
    const progress = Math.min(1, army.elapsed / army.route.seconds);
    const eased = progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
    const color = this.empireColor(state, army.empire);
    const isPlayer = army.empire === state.player;

    ctx.lineCap = "round";
    ctx.setLineDash([2, 6]);
    ctx.lineDashOffset = -time * 40;
    ctx.strokeStyle = isPlayer ? "rgba(255,240,200,0.85)" : "rgba(255,255,255,0.45)";
    ctx.lineWidth = isPlayer ? 2.2 : 1.4;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);

    // A swarm of troops trailing the banner.
    const dots = Math.min(14, 3 + Math.floor(Math.sqrt(army.troops)));
    for (let i = dots; i >= 1; i--) {
      const lag = i * 0.018;
      const t = Math.max(0, eased - lag);
      const [px, py] = at(t);
      const wobble = Math.sin(time * 9 + i * 1.7 + army.id) * 2.2;
      ctx.globalAlpha = 0.85 - i / (dots * 1.4);
      ctx.fillStyle = i % 3 === 0 ? "#fff6dc" : color;
      ctx.beginPath();
      ctx.arc(px + wobble, py - wobble * 0.6, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const [hx, hy] = at(eased);
    const radius = Math.min(11, 4.5 + Math.sqrt(army.troops) * 0.35);
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(hx, hy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2;
    ctx.strokeStyle = isPlayer ? "#fff" : "rgba(10,16,22,0.9)";
    ctx.stroke();
    if (isPlayer || camera.zoom > camera.minZoom * 4) {
      const label = String(Math.round(army.troops));
      ctx.font = `700 11px ${UI_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = "rgba(10,16,22,0.82)";
      ctx.beginPath();
      ctx.roundRect(hx - w / 2, hy - radius - 19, w, 15, 7.5);
      ctx.fill();
      ctx.fillStyle = "#fff6dc";
      ctx.fillText(label, hx, hy - radius - 11.5);
    }
  }

  private drawSparksAndTexts(input: RenderInput, camera: Camera): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const s of this.effects.sparks) {
      const [x, y] = camera.worldToScreen(s.at[0], s.at[1]);
      ctx.globalAlpha = 1 - s.age / s.life;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(x + s.x, y + s.y, s.size * (1 - (s.age / s.life) * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const text of this.effects.texts) {
      const t = (input.time - text.start) / text.duration;
      const [x, y] = camera.worldToScreen(text.at[0], text.at[1]);
      const rise = 34 * (1 - (1 - t) ** 2);
      ctx.globalAlpha = t < 0.15 ? t / 0.15 : 1 - smoothstep(0.6, 1, t);
      ctx.font = `italic 800 ${text.size}px ${DISPLAY_FONT}`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(8,12,18,0.85)";
      ctx.strokeText(text.text, x, y - 14 - rise);
      ctx.fillStyle = text.color;
      ctx.fillText(text.text, x, y - 14 - rise);
    }
    ctx.restore();
  }
}
