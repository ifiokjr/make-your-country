import { geoEqualEarth, type GeoProjection } from "d3-geo";
import { meshArcs } from "topojson-client";
import type { GeometryCollection, GeometryObject, Topology } from "topojson-specification";
import { AIR_SPEED_FACTOR, armySeconds } from "../game/balance.ts";
import { NEUTRAL, launchSources, type GameState, type Point, type Route, type Routing } from "../game/game.ts";
import type { AttackMode } from "../game/units.ts";
import type { World } from "../game/world.ts";

/** Projected map width in world units; everything on the map lives in this space. */
export const WORLD_WIDTH = 1000;

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ProjectedPolygon {
  /** First ring is the exterior (positive signed area), the rest are holes (negative). Packed x,y. */
  rings: Float32Array[];
  area: number;
  centroid: Point;
  bounds: Bounds;
}

export interface TerritoryShape {
  /** Sorted largest first. */
  polygons: ProjectedPolygon[];
  bounds: Bounds;
  /** Bounds of the territory's main land mass, used to place its flag. */
  coreBounds: Bounds;
  label: Point;
  area: number;
  /** Projected cities, in the territory's city order (capital first). */
  cities: Point[];
  /** Down-sampled outline vertices with the polygon each belongs to, for routing and hit slop. */
  samples: Float32Array;
  samplePolygon: Uint16Array;
}

export interface MapModel {
  projection: GeoProjection;
  shapes: TerritoryShape[];
  /** Projected arcs, packed x,y. */
  arcs: Float32Array[];
  /** Bounds of all land. */
  landBounds: Bounds;
  /** Outline of the projected globe. */
  sphere: Float32Array;
  graticule: Float32Array[];
  topology: Topology;
  collection: GeometryCollection;
  territoryOfGeometry: ReadonlyMap<GeometryObject, number>;
}

/** Runtime check for the fetched map file (JSON arrives untyped). */
export function isTopology(value: unknown): value is Topology {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { type?: unknown; arcs?: unknown; objects?: unknown };
  if (candidate.type !== "Topology" || !Array.isArray(candidate.arcs)) return false;
  const objects = candidate.objects as { territories?: { type?: unknown; geometries?: unknown } } | null | undefined;
  return objects?.territories?.type === "GeometryCollection" && Array.isArray(objects.territories.geometries);
}

const emptyBounds = (): Bounds => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

export function unionBounds(a: Bounds, b: Bounds): Bounds {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

function boundsOf(points: Float32Array, into: Bounds = emptyBounds()): Bounds {
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i]!;
    const y = points[i + 1]!;
    if (x < into.minX) into.minX = x;
    if (y < into.minY) into.minY = y;
    if (x > into.maxX) into.maxX = x;
    if (y > into.maxY) into.maxY = y;
  }
  return into;
}

function signedArea(ring: Float32Array): number {
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    sum += ring[i]! * ring[j + 1]! - ring[j]! * ring[i + 1]!;
  }
  return sum / 2;
}

function reverseRing(ring: Float32Array): Float32Array {
  const out = new Float32Array(ring.length);
  for (let i = 0; i < ring.length; i += 2) {
    out[ring.length - 2 - i] = ring[i]!;
    out[ring.length - 1 - i] = ring[i + 1]!;
  }
  return out;
}

function ringCentroid(ring: Float32Array): Point {
  let cx = 0;
  let cy = 0;
  let a = 0;
  const n = ring.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const cross = ring[i]! * ring[j + 1]! - ring[j]! * ring[i + 1]!;
    a += cross;
    cx += (ring[i]! + ring[j]!) * cross;
    cy += (ring[i + 1]! + ring[j + 1]!) * cross;
  }
  if (Math.abs(a) < 1e-9) return [ring[0]!, ring[1]!];
  return [cx / (3 * a), cy / (3 * a)];
}

function decodeArcs(topology: Topology, projection: GeoProjection): Float32Array[] {
  const transform = topology.transform;
  return topology.arcs.map((arc) => {
    const out = new Float32Array(arc.length * 2);
    let x = 0;
    let y = 0;
    arc.forEach((position, i) => {
      let lon: number;
      let lat: number;
      if (transform) {
        x += position[0]!;
        y += position[1]!;
        lon = x * transform.scale[0] + transform.translate[0];
        lat = y * transform.scale[1] + transform.translate[1];
      } else {
        lon = position[0]!;
        lat = position[1]!;
      }
      const projected = projection([lon, lat]) ?? [0, 0];
      out[i * 2] = projected[0];
      out[i * 2 + 1] = projected[1];
    });
    return out;
  });
}

/** Concatenate topology arcs (negative index = reversed) into one packed polyline. */
export function stitchArcs(arcs: readonly Float32Array[], indices: readonly number[]): Float32Array {
  const parts: number[] = [];
  indices.forEach((arcIndex, n) => {
    const reversed = arcIndex < 0;
    const arc = arcs[reversed ? ~arcIndex : arcIndex]!;
    const count = arc.length / 2;
    for (let k = n === 0 ? 0 : 1; k < count; k++) {
      const p = reversed ? count - 1 - k : k;
      parts.push(arc[p * 2]!, arc[p * 2 + 1]!);
    }
  });
  return Float32Array.from(parts);
}

function polygonFromArcs(arcs: readonly Float32Array[], rings: readonly number[][]): ProjectedPolygon {
  const projected = rings.map((ring, i) => {
    const points = stitchArcs(arcs, ring);
    const area = signedArea(points);
    // Normalise winding: exterior positive, holes negative, so non-zero fills merge cleanly across empires.
    return (i === 0) === area < 0 ? reverseRing(points) : points;
  });
  const exterior = projected[0]!;
  return { rings: projected, area: Math.abs(signedArea(exterior)), centroid: ringCentroid(exterior), bounds: boundsOf(exterior) };
}

function sampleOutline(polygons: readonly ProjectedPolygon[]): { samples: Float32Array; owners: Uint16Array } {
  const xs: number[] = [];
  const owners: number[] = [];
  const total = polygons.reduce((s, p) => s + p.rings[0]!.length / 2, 0);
  const step = Math.max(1, Math.floor(total / 320));
  polygons.forEach((polygon, index) => {
    const ring = polygon.rings[0]!;
    const count = ring.length / 2;
    const localStep = Math.min(step, Math.max(1, Math.floor(count / 3)));
    for (let k = 0; k < count; k += localStep) {
      xs.push(ring[k * 2]!, ring[k * 2 + 1]!);
      owners.push(index);
    }
  });
  return { samples: Float32Array.from(xs), owners: Uint16Array.from(owners) };
}

/** Main land plus any big nearby land (Hokkaido for Japan, North Island for New Zealand). */
function coreBoundsOf(polygons: readonly ProjectedPolygon[]): Bounds {
  const main = polygons[0]!;
  const diagonal = Math.hypot(main.bounds.maxX - main.bounds.minX, main.bounds.maxY - main.bounds.minY);
  const reach = Math.max(diagonal * 1.2, 40);
  let bounds = { ...main.bounds };
  for (const polygon of polygons.slice(1)) {
    if (polygon.area < main.area * 0.25) continue;
    const [cx, cy] = polygon.centroid;
    const dx = Math.max(main.bounds.minX - cx, 0, cx - main.bounds.maxX);
    const dy = Math.max(main.bounds.minY - cy, 0, cy - main.bounds.maxY);
    if (Math.hypot(dx, dy) <= reach) bounds = unionBounds(bounds, polygon.bounds);
  }
  return bounds;
}

function projectLine(projection: GeoProjection, coordinates: Array<[number, number]>): Float32Array {
  const out = new Float32Array(coordinates.length * 2);
  coordinates.forEach((c, i) => {
    const p = projection(c) ?? [0, 0];
    out[i * 2] = p[0];
    out[i * 2 + 1] = p[1];
  });
  return out;
}

export function createMapModel(topology: Topology, world: World): MapModel {
  const collection = topology.objects.territories as GeometryCollection;
  const projection = geoEqualEarth().fitWidth(WORLD_WIDTH, { type: "Sphere" });
  const arcs = decodeArcs(topology, projection);
  const geometryById = new Map(collection.geometries.map((g) => [String(g.id), g]));

  const shapes = world.territories.map((territory): TerritoryShape => {
    const geometry = geometryById.get(territory.id);
    if (!geometry) throw new Error(`No geometry for ${territory.id}`);
    const polygonArcs = geometry.type === "Polygon" ? [geometry.arcs] : geometry.type === "MultiPolygon" ? geometry.arcs : [];
    const polygons = polygonArcs.map((rings) => polygonFromArcs(arcs, rings)).sort((a, b) => b.area - a.area);
    if (polygons.length === 0) throw new Error(`Empty geometry for ${territory.id}`);
    const bounds = polygons.reduce((b, p) => unionBounds(b, p.bounds), emptyBounds());
    const label = projection([territory.label[0], territory.label[1]]) ?? polygons[0]!.centroid;
    const { samples, owners } = sampleOutline(polygons);
    return {
      polygons,
      bounds,
      coreBounds: coreBoundsOf(polygons),
      label: [label[0], label[1]],
      area: polygons.reduce((s, p) => s + p.area, 0),
      cities: territory.cities.map((city): Point => {
        const [x, y] = projection([city.lonLat[0], city.lonLat[1]]) ?? label;
        return [x, y];
      }),
      samples,
      samplePolygon: owners,
    };
  });

  const sphereCoords: Array<[number, number]> = [];
  for (let lat = -90; lat <= 90; lat += 2) sphereCoords.push([180, lat]);
  for (let lat = 90; lat >= -90; lat -= 2) sphereCoords.push([-180, lat]);
  const graticule: Float32Array[] = [];
  for (let lon = -180; lon <= 180; lon += 20) {
    const line: Array<[number, number]> = [];
    for (let lat = -80; lat <= 80; lat += 4) line.push([lon, lat]);
    graticule.push(projectLine(projection, line));
  }
  for (let lat = -60; lat <= 80; lat += 20) {
    const line: Array<[number, number]> = [];
    for (let lon = -180; lon <= 180; lon += 4) line.push([lon, lat]);
    graticule.push(projectLine(projection, line));
  }

  return {
    projection,
    shapes,
    arcs,
    landBounds: shapes.reduce((b, s) => unionBounds(b, s.bounds), emptyBounds()),
    sphere: projectLine(projection, sphereCoords),
    graticule,
    topology,
    collection,
    territoryOfGeometry: new Map(collection.geometries.map((g) => [g, world.byId.get(String(g.id)) ?? -1])),
  };
}

/**
 * Packed polylines for the arcs a mesh filter keeps. The filter receives the
 * territory indices on either side of an arc; both are equal for coastlines.
 */
export function meshLines(model: MapModel, filter: (a: number, b: number) => boolean): Float32Array[] {
  const territoryOf = (g: GeometryObject): number => model.territoryOfGeometry.get(g) ?? -1;
  const mesh = meshArcs(model.topology, model.collection, (a, b) => filter(territoryOf(a), territoryOf(b)));
  return mesh.arcs.map((line) => stitchArcs(model.arcs, line));
}

function pointInRing(ring: Float32Array, x: number, y: number): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i]!;
    const yi = ring[i + 1]!;
    const xj = ring[j]!;
    const yj = ring[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function shapeContains(shape: TerritoryShape, x: number, y: number): boolean {
  const b = shape.bounds;
  if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) return false;
  for (const polygon of shape.polygons) {
    const pb = polygon.bounds;
    if (x < pb.minX || x > pb.maxX || y < pb.minY || y > pb.maxY) continue;
    let inside = false;
    for (const ring of polygon.rings) if (pointInRing(ring, x, y)) inside = !inside;
    if (inside) return true;
  }
  return false;
}

/** Distance from a point to a territory's nearest sampled outline vertex. */
export function distanceToShape(shape: TerritoryShape, x: number, y: number): number {
  let best = Infinity;
  const s = shape.samples;
  for (let i = 0; i < s.length; i += 2) best = Math.min(best, Math.hypot(s[i]! - x, s[i + 1]! - y));
  return Math.min(best, Math.hypot(shape.label[0] - x, shape.label[1] - y));
}

function moveToward(from: Point, to: Point, distance: number): Point {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return from;
  const t = Math.min(1, distance / length);
  return [from[0] + dx * t, from[1] + dy * t];
}

interface Crossing {
  from: Point;
  to: Point;
  distance: number;
}

/** Armies leave from the closest stretch of the source and land a little inside the target. */
export function createRouting(model: MapModel): Routing {
  const cache = new Map<number, Crossing>();
  const crossing = (source: number, target: number): Crossing => {
    const key = source * 4096 + target;
    const cached = cache.get(key);
    if (cached) return cached;
    const a = model.shapes[source]!;
    const b = model.shapes[target]!;
    let best = Infinity;
    let ai = 0;
    let bi = 0;
    for (let i = 0; i < a.samples.length; i += 2) {
      for (let j = 0; j < b.samples.length; j += 2) {
        const d = (a.samples[i]! - b.samples[j]!) ** 2 + (a.samples[i + 1]! - b.samples[j + 1]!) ** 2;
        if (d < best) {
          best = d;
          ai = i;
          bi = j;
        }
      }
    }
    const aPoint: Point = [a.samples[ai]!, a.samples[ai + 1]!];
    const bPoint: Point = [b.samples[bi]!, b.samples[bi + 1]!];
    const aCentroid = a.polygons[a.samplePolygon[ai / 2]!]!.centroid;
    const bCentroid = b.polygons[b.samplePolygon[bi / 2]!]!.centroid;
    const from = moveToward(aPoint, aCentroid, Math.min(Math.hypot(aCentroid[0] - aPoint[0], aCentroid[1] - aPoint[1]) * 0.5, 14));
    const to = moveToward(bPoint, bCentroid, Math.min(Math.hypot(bCentroid[0] - bPoint[0], bCentroid[1] - bPoint[1]) * 0.5, 14));
    const result = { from, to, distance: Math.hypot(to[0] - from[0], to[1] - from[1]) };
    cache.set(key, result);
    return result;
  };

  return {
    route(state: GameState, empire: number, target: number, mode: AttackMode): Route | null {
      let best: (Crossing & { source: number }) | null = null;
      for (const source of launchSources(state.world, target, mode)) {
        if (state.owner[source] !== empire || state.owner[source] === NEUTRAL) continue;
        const c = crossing(source, target);
        if (!best || c.distance < best.distance) best = { ...c, source };
      }
      if (!best) return null;
      return { source: best.source, from: best.from, to: best.to, seconds: armySeconds(best.distance, mode === "air" ? AIR_SPEED_FACTOR : 1) };
    },
  };
}
