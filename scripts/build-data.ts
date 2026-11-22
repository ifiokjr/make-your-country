/**
 * Build-time data pipeline.
 *
 * Reads the raw Natural Earth 1:50m map-subunits GeoJSON from `data/raw/`
 * (gitignored, see README) and writes:
 *
 * - `src/data/world.topo.json`  – compact, simplified, quantized TopoJSON with
 *   one dissolved geometry per territory (playable countries + unclaimed land).
 * - `src/data/territories.json` – metadata: names, flags, continents, area,
 *   population, label anchors and land/sea adjacency.
 * - `public/flags/*.svg`        – the flag-icons SVGs the game actually uses.
 *
 * Run with: `pnpm data` (node --experimental-strip-types scripts/build-data.ts)
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from "geojson";
import { geoArea } from "d3-geo";
import { feature, merge, meshArcs, neighbors } from "topojson-client";
import { topology } from "topojson-server";
import { presimplify, quantile, simplify } from "topojson-simplify";
import type { GeometryCollection, MultiPolygon as TopoMultiPolygon, Objects, Polygon as TopoPolygon, Topology } from "topojson-specification";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW_PATH = join(ROOT, "data/raw/ne_50m_admin_0_map_subunits.geojson");
const RAW_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_map_subunits.geojson";
const OUT_TOPO = join(ROOT, "src/data/world.topo.json");
const OUT_META = join(ROOT, "src/data/territories.json");
const OUT_FLAGS = join(ROOT, "public/flags");
const FLAG_SOURCE = join(ROOT, "node_modules/flag-icons/flags/4x3");

const EARTH_RADIUS_KM = 6371;
/** Islands smaller than this are dropped unless they are a territory's main land. */
const MIN_ISLAND_KM2 = 90;
/** Territories whose coasts are this close can attack each other across the sea. */
const SEA_RANGE_KM = 650;
/** Islands with no land border get at least this many sea links, so remote islands are never stranded. */
const MIN_LINKS = 3;
/** Keep this fraction of the most significant points after topology simplification. */
const SIMPLIFY_QUANTILE = 0.3;
/** Territories smaller than this keep every vertex, so micro-states still have a shape to fill with their flag. */
const PROTECT_BELOW_KM2 = 2500;
const QUANTIZATION = 1e5;

/** The 193 UN member states (ISO 3166-1 alpha-3). */
const UN_MEMBERS = `
AFG ALB DZA AND AGO ATG ARG ARM AUS AUT AZE BHS BHR BGD BRB BLR BEL BLZ BEN BTN BOL BIH BWA BRA BRN BGR BFA BDI
CPV KHM CMR CAN CAF TCD CHL CHN COL COM COG COD CRI CIV HRV CUB CYP CZE PRK DNK DJI DMA DOM ECU EGY SLV GNQ ERI
EST SWZ ETH FJI FIN FRA GAB GMB GEO DEU GHA GRC GRD GTM GIN GNB GUY HTI HND HUN ISL IND IDN IRN IRQ IRL ISR ITA
JAM JPN JOR KAZ KEN KIR KWT KGZ LAO LVA LBN LSO LBR LBY LIE LTU LUX MDG MWI MYS MDV MLI MLT MHL MRT MUS MEX FSM
MDA MCO MNG MNE MAR MOZ MMR NAM NRU NPL NLD NZL NIC NER NGA MKD NOR OMN PAK PLW PAN PNG PRY PER PHL POL PRT QAT
KOR ROU RUS RWA KNA LCA VCT WSM SMR STP SAU SEN SRB SYC SLE SGP SVK SVN SLB SOM ZAF SSD ESP LKA SDN SUR SWE CHE
SYR TJK TZA THA TLS TGO TON TTO TUN TUR TKM TUV UGA UKR ARE GBR USA URY UZB VUT VEN VNM YEM ZMB ZWE
`.trim().split(/\s+/);

/** United Kingdom is played as its four nations. */
const UK_NATIONS = ["ENG", "SCT", "WLS", "NIR"] as const;
/** Playable territories that are not UN members. */
const EXTRA_PLAYABLE = ["VAT", "PSE", "FRO"] as const;
/** Land that is drawn and conquerable but not pickable. */
const UNCLAIMED: Readonly<Record<string, string>> = { TWN: "Taiwan", KOS: "Kosovo", SAH: "Western Sahara", KAS: "Siachen Glacier" };

/** Natural Earth uses non-ISO codes for a few entities. */
const NE_TO_ID: Readonly<Record<string, string>> = { SDS: "SSD", PSX: "PSE", SAH: "ESH", KOS: "XKX", TWN: "TWN", KAS: "KAS" };
/** Breakaway regions folded into the internationally recognised state. */
const FOLDED_INTO: Readonly<Record<string, string>> = { SOL: "SOM", CYN: "CYP" };
/** Sovereign codes whose dependencies go to a specific playable territory. */
const SOVEREIGN_OVERRIDES: Readonly<Record<string, string>> = { GB1: "ENG" };

const FLAG_CODES: Readonly<Record<string, string>> = { ENG: "gb-eng", SCT: "gb-sct", WLS: "gb-wls", NIR: "gb-nir" };

const NAME_OVERRIDES: Readonly<Record<string, string>> = {
  ATG: "Antigua and Barbuda", BIH: "Bosnia and Herzegovina", BRN: "Brunei", CAF: "Central African Republic",
  CIV: "Côte d'Ivoire", COD: "DR Congo", COG: "Republic of the Congo", CPV: "Cabo Verde", CZE: "Czechia",
  DOM: "Dominican Republic", FRO: "Faroe Islands", FSM: "Micronesia", GMB: "Gambia", GNQ: "Equatorial Guinea",
  KNA: "Saint Kitts and Nevis", KOR: "South Korea", LAO: "Laos", LCA: "Saint Lucia", MHL: "Marshall Islands",
  MKD: "North Macedonia", NIR: "Northern Ireland", PRK: "North Korea", PSE: "Palestine", RUS: "Russia",
  SLB: "Solomon Islands", SSD: "South Sudan", STP: "São Tomé and Príncipe", SWZ: "Eswatini", TLS: "Timor-Leste",
  TTO: "Trinidad and Tobago", USA: "United States", VAT: "Vatican City", VCT: "Saint Vincent and the Grenadines",
  SYR: "Syria", IRN: "Iran", VNM: "Vietnam", MDA: "Moldova", TZA: "Tanzania", BOL: "Bolivia", VEN: "Venezuela",
  BHS: "Bahamas", SRB: "Serbia",
};

/** Natural Earth's continent with the open-ocean bucket resolved. */
const CONTINENT_OVERRIDES: Readonly<Record<string, string>> = { RUS: "Europe", MDV: "Asia", MUS: "Africa", SYC: "Africa", TUR: "Asia", CYP: "Europe" };
const CONTINENTS = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"] as const;

interface RawProperties {
  ADM0_A3: string;
  SU_A3: string;
  SOV_A3: string;
  TYPE: string;
  NAME: string;
  ADMIN: string;
  ISO_A2_EH: string;
  CONTINENT: string;
  POP_EST: number;
  LABEL_X: number;
  LABEL_Y: number;
}

type RawFeature = Feature<Polygon | MultiPolygon, RawProperties>;

interface TerritoryRecord {
  id: string;
  name: string;
  flag: string | null;
  continent: string;
  playable: boolean;
  areaKm2: number;
  population: number;
  label: [number, number];
  land: string[];
  sea: string[];
}

function loadRaw(): FeatureCollection<Polygon | MultiPolygon, RawProperties> {
  if (!existsSync(RAW_PATH)) {
    throw new Error(`Missing ${RAW_PATH}.\nDownload it first:\n  mkdir -p data/raw && curl -L -o ${RAW_PATH} ${RAW_URL}`);
  }
  return JSON.parse(readFileSync(RAW_PATH, "utf8")) as FeatureCollection<Polygon | MultiPolygon, RawProperties>;
}

function neCode(iso3: string): string {
  for (const [ne, id] of Object.entries(NE_TO_ID)) if (id === iso3) return ne;
  return iso3;
}

function idFor(ne: string): string {
  return NE_TO_ID[ne] ?? ne;
}

/** Spherical area of one polygon in km², robust to ring orientation. */
function polygonAreaKm2(rings: Position[][]): number {
  const steradians = geoArea({ type: "Polygon", coordinates: rings });
  const corrected = steradians > 2 * Math.PI ? 4 * Math.PI - steradians : steradians;
  return corrected * EARTH_RADIUS_KM * EARTH_RADIUS_KM;
}

function polygonsOf(geometry: Polygon | MultiPolygon): Position[][][] {
  return geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
}

function main(): void {
  const raw = loadRaw();
  const unMembers = new Set(UN_MEMBERS);
  if (unMembers.size !== 193) throw new Error(`Expected 193 UN members, got ${unMembers.size}`);

  const playableIds = new Set<string>([...UN_MEMBERS.filter((code) => code !== "GBR"), ...UK_NATIONS, ...EXTRA_PLAYABLE]);
  const unclaimedIds = new Set(Object.keys(UNCLAIMED).map(idFor));

  // Sovereign code (SOV_A3) -> playable territory, from the playable features themselves.
  const sovereignToId = new Map<string, string>(Object.entries(SOVEREIGN_OVERRIDES));
  // Prefer the sovereign's own homeland feature; fall back to any of its non-dependency subunits (e.g. USA).
  const homelandTypes = [["Sovereign country", "Country", "Sovereignty", "Disputed"], ["Geo subunit", "Geo unit"]];
  for (const types of homelandTypes) {
    for (const f of raw.features) {
      const id = idFor(f.properties.ADM0_A3);
      if (playableIds.has(id) && types.includes(f.properties.TYPE) && !sovereignToId.has(f.properties.SOV_A3)) {
        sovereignToId.set(f.properties.SOV_A3, id);
      }
    }
  }

  /** Which territory a raw subunit belongs to, and whether it is that territory's own land. */
  function assign(props: RawProperties): { id: string; direct: boolean } | null {
    const { ADM0_A3: adm0, SU_A3: su, SOV_A3: sov } = props;
    if (adm0 === "ATA") return null; // Antarctica is dropped, see README.
    if (adm0 === "GBR") return { id: su, direct: true };
    if (su === "RUC") return { id: "UKR", direct: false }; // Crimea: internationally recognised as Ukraine.
    const direct = idFor(adm0);
    if (playableIds.has(direct) || unclaimedIds.has(direct)) return { id: direct, direct: true };
    const folded = FOLDED_INTO[adm0];
    if (folded) return { id: folded, direct: false };
    const sovereign = sovereignToId.get(sov);
    if (sovereign) return { id: sovereign, direct: false };
    throw new Error(`Unassigned subunit ${adm0}/${su} (${props.NAME})`);
  }

  // Group the raw subunits by territory.
  const groups = new Map<string, RawFeature[]>();
  const directGroups = new Map<string, RawFeature[]>();
  for (const f of raw.features) {
    const target = assign(f.properties);
    if (!target) continue;
    const list = groups.get(target.id) ?? [];
    list.push(f);
    groups.set(target.id, list);
    if (target.direct) directGroups.set(target.id, [...(directGroups.get(target.id) ?? []), f]);
  }
  for (const id of [...playableIds, ...unclaimedIds]) {
    if (!groups.has(id)) throw new Error(`No geometry for ${id} (NE ${neCode(id)})`);
  }

  // Dissolve each territory's subunits through a full-precision topology.
  const subunits: FeatureCollection = { type: "FeatureCollection", features: raw.features.filter((f) => assign(f.properties)) };
  const rawTopology = topology({ subunits });
  const subunitCollection = rawTopology.objects.subunits as GeometryCollection<RawProperties>;
  const geometriesById = new Map<string, Array<TopoPolygon<RawProperties> | TopoMultiPolygon<RawProperties>>>();
  for (const geometry of subunitCollection.geometries) {
    if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") continue;
    const target = geometry.properties ? assign(geometry.properties) : null;
    if (!target) continue;
    geometriesById.set(target.id, [...(geometriesById.get(target.id) ?? []), geometry]);
  }

  const records: TerritoryRecord[] = [];
  const mergedFeatures: Array<Feature<MultiPolygon, { id: string }>> = [];
  for (const [id, features] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const dissolved = merge(rawTopology, geometriesById.get(id) ?? []);
    const polygons = dissolved.coordinates.map((rings) => ({ rings, area: polygonAreaKm2(rings) })).sort((a, b) => b.area - a.area);
    const areaKm2 = polygons.reduce((sum, p) => sum + p.area, 0);
    const kept = polygons.filter((p, index) => index === 0 || p.area >= MIN_ISLAND_KM2 || (polygons[0]!.area < 500 && index < 4));
    mergedFeatures.push({ type: "Feature", id, properties: { id }, geometry: { type: "MultiPolygon", coordinates: kept.map((p) => p.rings) } });

    // Label anchor and naming come from the territory's own (non-dependency) land, largest first.
    const home = [...(directGroups.get(id) ?? features)].sort(
      (a, b) => polygonsOf(b.geometry).reduce((s, r) => s + polygonAreaKm2(r), 0) - polygonsOf(a.geometry).reduce((s, r) => s + polygonAreaKm2(r), 0),
    );
    const main = home[0]!;
    const playable = playableIds.has(id);
    records.push({
      id,
      name: UNCLAIMED[neCode(id)] ?? NAME_OVERRIDES[id] ?? (main.properties.ADM0_A3 === "GBR" ? main.properties.NAME : main.properties.ADMIN),
      flag: playable ? (FLAG_CODES[id] ?? main.properties.ISO_A2_EH.toLowerCase()) : null,
      continent: continentOf(id, main.properties.CONTINENT),
      playable,
      areaKm2: Math.round(areaKm2 * 10) / 10,
      population: populationOf(features),
      label: [round(main.properties.LABEL_X, 3), round(main.properties.LABEL_Y, 3)],
      land: [],
      sea: [],
    });
  }

  // Compact topology for the client.
  const territories: FeatureCollection = { type: "FeatureCollection", features: mergedFeatures };
  // @types/topojson-simplify constrains properties to `{}` while topojson-server returns nullable GeoJSON properties.
  const unsimplified = topology({ territories }) as Topology<Objects>;
  const weighted = presimplify(unsimplified);
  protectSmallTerritories(weighted, new Set(records.filter((r) => r.areaKm2 < PROTECT_BELOW_KM2).map((r) => r.id)));
  const simplified = simplify(weighted, quantile(weighted, SIMPLIFY_QUANTILE));
  const world = topology({ territories: feature(simplified, simplified.objects.territories!) }, QUANTIZATION);
  // `topology` with quantization re-derives arcs; strip per-geometry properties (ids are enough).
  const collection = world.objects.territories as GeometryCollection;
  for (const g of collection.geometries) delete g.properties;

  // Adjacency: shared borders on land, plus short hops across the sea.
  const order = collection.geometries.map((g) => String(g.id));
  const landNeighbors = neighbors(collection.geometries);
  const coastPoints = sampleCoastPoints(world);
  const byId = new Map(records.map((r) => [r.id, r]));
  order.forEach((id, index) => {
    const record = byId.get(id)!;
    record.land = (landNeighbors[index] ?? []).map((n) => order[n]!).sort();
  });
  linkSeaNeighbors(order, coastPoints, byId);
  assertConnected(records);

  // Flags.
  rmSync(OUT_FLAGS, { recursive: true, force: true });
  mkdirSync(OUT_FLAGS, { recursive: true });
  for (const record of records) {
    if (!record.flag) continue;
    const source = join(FLAG_SOURCE, `${record.flag}.svg`);
    if (!existsSync(source)) throw new Error(`Missing flag ${record.flag} for ${record.id}`);
    copyFileSync(source, join(OUT_FLAGS, `${record.flag}.svg`));
  }

  mkdirSync(dirname(OUT_TOPO), { recursive: true });
  writeFileSync(OUT_TOPO, JSON.stringify(world));
  writeFileSync(OUT_META, JSON.stringify({ seaRangeKm: SEA_RANGE_KM, territories: records }, null, 1) + "\n");

  const playableCount = records.filter((r) => r.playable).length;
  console.log(`territories: ${records.length} (playable ${playableCount}, unclaimed ${records.length - playableCount})`);
  console.log(`arcs: ${world.arcs.length}, points: ${world.arcs.reduce((s, a) => s + a.length, 0)}`);
  console.log(`world.topo.json: ${(statSync(OUT_TOPO).size / 1024).toFixed(1)} KB`);
  console.log(`territories.json: ${(statSync(OUT_META).size / 1024).toFixed(1)} KB`);
  const isolated = records.filter((r) => r.land.length === 0 && r.sea.length < MIN_LINKS);
  if (isolated.length) throw new Error(`Under-linked: ${isolated.map((r) => r.id).join(", ")}`);
}

function continentOf(id: string, raw: string): string {
  const continent = CONTINENT_OVERRIDES[id] ?? raw;
  if (!(CONTINENTS as readonly string[]).includes(continent)) throw new Error(`Unknown continent "${continent}" for ${id}`);
  return continent;
}

/**
 * Natural Earth repeats a country-wide estimate on the main subunit for some
 * countries (Japan, Korea…) while splitting it for others (Belgium, Russia…).
 * Per admin-0 group: use the main subunit's figure when one exists, else sum.
 */
function populationOf(features: RawFeature[]): number {
  const byAdmin = new Map<string, RawFeature[]>();
  for (const f of features) {
    const key = f.properties.ADM0_A3 === "GBR" ? f.properties.SU_A3 : f.properties.ADM0_A3;
    byAdmin.set(key, [...(byAdmin.get(key) ?? []), f]);
  }
  let total = 0;
  for (const [adm0, list] of byAdmin) {
    const mainUnit = list.find((f) => f.properties.SU_A3 === adm0);
    total += mainUnit ? mainUnit.properties.POP_EST : list.reduce((s, f) => s + f.properties.POP_EST, 0);
  }
  return Math.round(total);
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

interface CoastSample {
  /** Outline points as unit vectors, packed xyz. */
  points: Float64Array;
  /** Axis-aligned 3D bounds of the unit vectors: min xyz, max xyz. */
  bounds: [number, number, number, number, number, number];
}

/** Down-sampled outline points per territory for sea-distance checks. */
function sampleCoastPoints(world: Topology): Map<string, CoastSample> {
  const samples = new Map<string, CoastSample>();
  const collection = world.objects.territories as GeometryCollection;
  // Arcs used by a single geometry are coastline; land borders never launch a sea crossing.
  const coastline = new Set(meshArcs(world, collection, (a, b) => a === b).arcs.flat());
  for (const geometry of collection.geometries) {
    const xyz: number[] = [];
    const rings = geometry.type === "Polygon" ? geometry.arcs : geometry.type === "MultiPolygon" ? geometry.arcs.flat() : [];
    for (const ring of rings) {
      for (const arcIndex of ring) {
        const index = arcIndex < 0 ? ~arcIndex : arcIndex;
        if (!coastline.has(index)) continue;
        const line = feature(world, { type: "LineString", arcs: [index] }).geometry.coordinates;
        const step = Math.max(1, Math.floor(line.length / 60));
        for (let i = 0; i < line.length; i += step) {
          const lon = (line[i]![0]! * Math.PI) / 180;
          const lat = (line[i]![1]! * Math.PI) / 180;
          xyz.push(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
        }
      }
    }
    const bounds: CoastSample["bounds"] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < xyz.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        bounds[axis] = Math.min(bounds[axis]!, xyz[i + axis]!);
        bounds[axis + 3] = Math.max(bounds[axis + 3]!, xyz[i + axis]!);
      }
    }
    samples.set(String(geometry.id), { points: Float64Array.from(xyz), bounds });
  }
  return samples;
}

function minDistanceKm(a: CoastSample, b: CoastSample): number {
  let bestDot = -1;
  const p = a.points;
  const q = b.points;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
    for (let j = 0; j < q.length; j += 3) {
      const dot = x * q[j]! + y * q[j + 1]! + z * q[j + 2]!;
      if (dot > bestDot) bestDot = dot;
    }
  }
  return Math.acos(Math.min(1, bestDot)) * EARTH_RADIUS_KM;
}

/** Cheap rejection: are the 3D boxes further apart than the chord for `km`? */
function boundsMayBeWithin(a: CoastSample, b: CoastSample, km: number): boolean {
  const chord = 2 * Math.sin(km / EARTH_RADIUS_KM / 2);
  for (let axis = 0; axis < 3; axis++) {
    if (a.bounds[axis]! - chord > b.bounds[axis + 3]! || b.bounds[axis]! - chord > a.bounds[axis + 3]!) return false;
  }
  return true;
}

function linkSeaNeighbors(order: string[], coast: Map<string, CoastSample>, byId: Map<string, TerritoryRecord>): void {
  const sea = new Map<string, Set<string>>(order.map((id) => [id, new Set<string>()]));
  const link = (a: string, b: string): void => {
    if (a === b || byId.get(a)!.land.includes(b)) return;
    sea.get(a)!.add(b);
    sea.get(b)!.add(a);
  };
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      const a = coast.get(order[i]!)!;
      const b = coast.get(order[j]!)!;
      if (boundsMayBeWithin(a, b, SEA_RANGE_KM) && minDistanceKm(a, b) <= SEA_RANGE_KM) link(order[i]!, order[j]!);
    }
  }
  // Remote islands: link to their nearest territories regardless of range.
  for (const id of order) {
    const record = byId.get(id)!;
    if (record.land.length > 0 || sea.get(id)!.size >= MIN_LINKS) continue;
    const nearest = order
      .filter((other) => other !== id)
      .map((other) => ({ other, km: minDistanceKm(coast.get(id)!, coast.get(other)!) }))
      .sort((x, y) => x.km - y.km);
    for (const { other } of nearest) {
      if (sea.get(id)!.size >= MIN_LINKS) break;
      link(id, other);
    }
  }
  for (const id of order) byId.get(id)!.sea = [...sea.get(id)!].sort();
}

function assertConnected(records: TerritoryRecord[]): void {
  const byId = new Map(records.map((r) => [r.id, r]));
  const seen = new Set<string>([records[0]!.id]);
  const queue = [records[0]!.id];
  while (queue.length) {
    const record = byId.get(queue.pop()!)!;
    for (const next of [...record.land, ...record.sea]) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  if (seen.size !== records.length) {
    throw new Error(`Map graph is disconnected: ${records.filter((r) => !seen.has(r.id)).map((r) => r.id).join(", ")}`);
  }
}

main();

/** Pins every vertex of the given territories' arcs so simplification cannot collapse them. */
function protectSmallTerritories(weighted: Topology<Objects>, ids: ReadonlySet<string>): void {
  const collection = weighted.objects.territories as GeometryCollection;
  const pin = (arc: number): void => {
    for (const point of weighted.arcs[arc < 0 ? ~arc : arc] ?? []) point[2] = Infinity;
  };
  for (const geometry of collection.geometries) {
    if (!ids.has(String(geometry.id))) continue;
    if (geometry.type === "Polygon") geometry.arcs.flat().forEach(pin);
    if (geometry.type === "MultiPolygon") geometry.arcs.flat(2).forEach(pin);
  }
}
