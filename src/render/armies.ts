import type { Army } from "../game/game.ts";
import { attackPower, formatCount, type AttackMode, type UnitKind } from "../game/units.ts";
import { unitPath } from "./unit-icons.ts";

type ScreenPoint = readonly [number, number];

/** A route on screen: where an army is at `t` (0 at launch, 1 on arrival). */
export interface ScreenPath {
  at(t: number): ScreenPoint;
}

export interface ArmyStyle {
  color: string;
  ink: string;
  isPlayer: boolean;
  showLabel: boolean;
  font: string;
}

/** At most this many icons of one kind travel with an army; the label carries the real strength. */
const MAX_ICONS = 3;
const ICON_SIZE: Record<UnitKind, number> = { infantry: 0, tank: 22, ship: 28, jet: 24 };
/** Screen pixels between icons of the same kind. */
const ICON_SPACING = 19;

function quadratic(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number): ScreenPath {
  return {
    at(t) {
      const u = 1 - t;
      return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
    },
  };
}

/**
 * The route each kind of attack takes on screen: armies march straight over land,
 * fleets sail a wide curve (bending to one side, varied by army so parallel fleets
 * don't overlap) and jets fly a high arc above it all.
 */
export function routeFor(kind: "land" | "sea" | "air", from: ScreenPoint, to: ScreenPoint, variant: number): ScreenPath {
  const [x0, y0] = from;
  const [x1, y1] = to;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const length = Math.hypot(dx, dy) || 1;
  if (kind === "land") return quadratic(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2, x1, y1);
  if (kind === "sea") {
    const side = variant % 2 === 0 ? 1 : -1;
    const bend = length * 0.28 * side;
    return quadratic(x0, y0, (x0 + x1) / 2 - (dy / length) * bend, (y0 + y1) / 2 + (dx / length) * bend, x1, y1);
  }
  const lift = Math.max(40, length * 0.5);
  return quadratic(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2 - lift, x1, y1);
}

/** Ease in and out, so armies set off and arrive gently. */
export function easeArmy(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
}

function heading(path: ScreenPath, t: number): number {
  const a = path.at(Math.max(0, t - 0.01));
  const b = path.at(Math.min(1, t + 0.01));
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

/**
 * Draw one unit silhouette centred on (x, y). Top-down jets turn to any heading;
 * side-view tanks and ships face left or right and only tilt a little, so they
 * never drive upside down.
 */
function drawIcon(ctx: CanvasRenderingContext2D, kind: UnitKind, x: number, y: number, angle: number, size: number, style: ArmyStyle): void {
  ctx.save();
  ctx.translate(x, y);
  if (kind === "jet") ctx.rotate(angle);
  else {
    const facingLeft = Math.cos(angle) < 0;
    const tilt = facingLeft ? angle - Math.PI : angle;
    const wrapped = Math.atan2(Math.sin(tilt), Math.cos(tilt));
    const maxTilt = kind === "ship" ? 0.2 : 0.45;
    ctx.rotate(Math.max(-maxTilt, Math.min(maxTilt, wrapped)));
    if (facingLeft) ctx.scale(-1, 1);
  }
  const scale = size / 24;
  ctx.scale(scale, scale);
  ctx.translate(-12, -12);
  const path = unitPath(kind);
  // A soft drop shadow lifts the icon off a land painted in its own colour.
  ctx.shadowColor = "rgba(4,8,12,0.75)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 1.5;
  ctx.lineJoin = "round";
  // A dark outer edge and a light inner one read on any land or sea, even land of the icon's own colour.
  ctx.lineWidth = 4.4 / scale;
  ctx.strokeStyle = style.ink;
  ctx.stroke(path);
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 1.8 / scale;
  ctx.strokeStyle = style.isPlayer ? "#fff8e6" : "rgba(255,248,230,0.55)";
  ctx.stroke(path);
  ctx.fillStyle = style.color;
  ctx.fill(path);
  ctx.restore();
}

function iconCount(count: number): number {
  return Math.min(MAX_ICONS, Math.max(count >= 1 ? 1 : 0, Math.ceil(Math.log2(count + 1))));
}

/** Infantry: a swarm of dots trailing along the route. */
function drawInfantry(ctx: CanvasRenderingContext2D, path: ScreenPath, t: number, count: number, army: Army, time: number, style: ArmyStyle, length: number): void {
  const dots = Math.min(14, 3 + Math.floor(Math.sqrt(count) / 4));
  const step = 7 / Math.max(length, 1);
  for (let i = dots; i >= 1; i--) {
    const [px, py] = path.at(Math.max(0, t - i * step));
    const wobble = Math.sin(time * 9 + i * 1.7 + army.id) * 2.2;
    ctx.globalAlpha = 0.9 - i / (dots * 1.4);
    ctx.fillStyle = i % 3 === 0 ? "#fff6dc" : style.color;
    ctx.beginPath();
    ctx.arc(px + wobble, py - wobble * 0.6, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Tanks roll in a column, kicking up dust. */
function drawTanks(ctx: CanvasRenderingContext2D, path: ScreenPath, t: number, count: number, time: number, style: ArmyStyle, length: number): ScreenPoint {
  const icons = iconCount(count);
  const step = ICON_SPACING / Math.max(length, 1);
  let lead: ScreenPoint = path.at(t);
  for (let i = icons - 1; i >= 0; i--) {
    const at = Math.max(0, t - i * step);
    const [x, y] = path.at(at);
    if (i === 0) lead = [x, y];
    const angle = heading(path, at);
    // Dust behind the tracks.
    for (let d = 1; d <= 3; d++) {
      const [bx, by] = path.at(Math.max(0, at - d * 0.012));
      ctx.globalAlpha = 0.22 - d * 0.05;
      ctx.fillStyle = "#e7d3a8";
      ctx.beginPath();
      ctx.arc(bx, by + 4, 2.5 + d + Math.sin(time * 7 + d + i) * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const bob = Math.sin(time * 18 + i * 2) * 0.6;
    drawIcon(ctx, "tank", x, y + bob, angle, ICON_SIZE.tank + (style.isPlayer ? 2 : 0), style);
  }
  return lead;
}

/** Warships sail with a foaming wake. */
function drawShips(ctx: CanvasRenderingContext2D, path: ScreenPath, t: number, count: number, time: number, style: ArmyStyle, length: number): ScreenPoint {
  const icons = iconCount(count);
  const step = (ICON_SPACING + 6) / Math.max(length, 1);
  let lead: ScreenPoint = path.at(t);
  for (let i = icons - 1; i >= 0; i--) {
    const at = Math.max(0, t - i * step);
    const [x, y] = path.at(at);
    if (i === 0) lead = [x, y];
    const angle = heading(path, at);
    // A V-shaped wake opening out behind the stern.
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = 1.3;
    ctx.lineCap = "round";
    const back = Math.max(0, at - 0.05);
    const [wx, wy] = path.at(back);
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    const spread = 6 + Math.sin(time * 5 + i) * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y + 5);
    ctx.lineTo(wx + nx * spread, wy + 5 + ny * spread);
    ctx.moveTo(x, y + 5);
    ctx.lineTo(wx - nx * spread, wy + 5 - ny * spread);
    ctx.stroke();
    const roll = Math.sin(time * 3 + i * 1.3) * 1.2;
    drawIcon(ctx, "ship", x, y + roll, angle, ICON_SIZE.ship + (style.isPlayer ? 2 : 0), style);
  }
  return lead;
}

/** Jets fly high with contrails, their shadows racing along the ground below. */
function drawJets(
  ctx: CanvasRenderingContext2D,
  path: ScreenPath,
  ground: ScreenPath,
  t: number,
  count: number,
  style: ArmyStyle,
  length: number,
): ScreenPoint {
  const icons = iconCount(count);
  const step = ICON_SPACING / Math.max(length, 1);
  let lead: ScreenPoint = path.at(t);
  for (let i = icons - 1; i >= 0; i--) {
    const at = Math.max(0, t - i * step);
    const [x, y] = path.at(at);
    if (i === 0) lead = [x, y];
    const [gx, gy] = ground.at(at);
    ctx.fillStyle = "rgba(8,12,18,0.28)";
    ctx.beginPath();
    ctx.ellipse(gx, gy, 7, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    // Contrail: a fading white line along the arc behind the jet.
    ctx.lineCap = "round";
    const trail = 0.3;
    const segments = 10;
    for (let s = 0; s < segments; s++) {
      const a = Math.max(0, at - (trail * (s + 1)) / segments);
      const b = Math.max(0, at - (trail * s) / segments);
      if (a === b) continue;
      const [ax, ay] = path.at(a);
      const [bx, by] = path.at(b);
      ctx.strokeStyle = `rgba(255,255,255,${0.6 * (1 - s / segments)})`;
      ctx.lineWidth = 2.4 - s * 0.15;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    drawIcon(ctx, "jet", x, y, heading(path, at), ICON_SIZE.jet + (style.isPlayer ? 2 : 0), style);
  }
  return lead;
}

/** Paratroopers drifting down over the target at the end of an air strike. */
function drawParachutes(ctx: CanvasRenderingContext2D, to: ScreenPoint, progress: number, count: number, army: Army, style: ArmyStyle): void {
  if (count < 1 || progress < 0.75) return;
  const fall = (progress - 0.75) / 0.25;
  const chutes = Math.min(5, 1 + Math.floor(Math.log2(count + 1)));
  for (let i = 0; i < chutes; i++) {
    const x = to[0] + (i - (chutes - 1) / 2) * 9 + Math.sin(army.id + i) * 3;
    const y = to[1] - 34 * (1 - fall) - (i % 2) * 6;
    ctx.globalAlpha = Math.min(1, fall * 3);
    ctx.fillStyle = "#fff6dc";
    ctx.beginPath();
    ctx.arc(x, y - 5, 4, Math.PI, 0);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,246,220,0.7)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x - 4, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + 4, y - 5);
    ctx.stroke();
    ctx.fillStyle = style.color;
    ctx.beginPath();
    ctx.arc(x, y + 1, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawLabel(ctx: CanvasRenderingContext2D, at: ScreenPoint, text: string, style: ArmyStyle): void {
  ctx.font = `700 11px ${style.font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 10;
  const [x, y] = at;
  ctx.fillStyle = "rgba(10,16,22,0.82)";
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 27, w, 15, 7.5);
  ctx.fill();
  ctx.fillStyle = style.isPlayer ? "#ffe2a3" : "#fff6dc";
  ctx.fillText(text, x, y - 19.5);
}

/**
 * One army in flight, drawn by what it carries: infantry march as dots, tanks roll
 * in a column along the land route, warships sail a curved sea route (carrying any
 * troops aboard) and jets fly a high arc with a contrail. The label is the army's
 * attack power, the same scale as a target's Defence.
 */
export function drawArmy(ctx: CanvasRenderingContext2D, army: Army, from: ScreenPoint, to: ScreenPoint, time: number, style: ArmyStyle): void {
  const mode: AttackMode = army.mode;
  const path = routeFor(mode, from, to, army.id);
  const ground = routeFor("land", from, to, army.id);
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const progress = army.elapsed / army.route.seconds;
  const t = easeArmy(progress);
  const units = army.units;

  // The route ahead, dashed and drifting.
  ctx.lineCap = "round";
  ctx.setLineDash(mode === "air" ? [1, 7] : [2, 6]);
  ctx.lineDashOffset = -time * 40;
  ctx.strokeStyle = style.isPlayer ? "rgba(255,240,200,0.85)" : "rgba(255,255,255,0.45)";
  ctx.lineWidth = style.isPlayer ? 2.2 : 1.4;
  ctx.beginPath();
  const samples = 24;
  for (let i = 0; i <= samples; i++) {
    const [x, y] = path.at(i / samples);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  let lead: ScreenPoint = path.at(t);
  if (mode === "sea") {
    // Troops and tanks ride aboard; the fleet is what you see.
    lead = drawShips(ctx, path, t, Math.max(1, units.ship), time, style, length);
  } else if (mode === "land") {
    if (units.infantry >= 1) drawInfantry(ctx, path, t, units.infantry, army, time, style, length);
    if (units.tank >= 1) lead = drawTanks(ctx, path, t, units.tank, time, style, length);
    else if (units.infantry >= 1) {
      const [x, y] = path.at(t);
      ctx.fillStyle = style.color;
      ctx.strokeStyle = style.isPlayer ? "#fff8e6" : style.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    drawParachutes(ctx, to, progress, units.infantry, army, style);
  }
  // Jets escort any attack from above.
  if (units.jet >= 1) {
    const sky = mode === "air" ? path : routeFor("air", from, to, army.id);
    const jet = drawJets(ctx, sky, ground, t, units.jet, style, length);
    if (mode === "air" || (mode === "land" && units.infantry < 1 && units.tank < 1)) lead = jet;
  }
  if (style.showLabel) drawLabel(ctx, lead, formatCount(attackPower(units, mode)), style);
}
