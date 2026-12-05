/**
 * Build-time data pipeline.
 *
 * Reads the raw Natural Earth 1:50m map-subunits GeoJSON from `data/raw/`
 * (gitignored, see README) and writes:
 *
 * - `src/data/world.topo.json`  – compact, simplified, quantized TopoJSON with
 *   one dissolved geometry per territory (playable countries + unclaimed land).
 * - `src/data/territories.json` – metadata: names, flags, continents, area,
 *   population, label anchors, land/sea adjacency and cities.
 *
 * Cities come from Natural Earth's 1:50m populated places, assigned to the
 * territory whose land contains them (so Cardiff is Welsh, not "GBR"). Each
 * territory keeps its capital plus its largest cities, at most `MAX_CITIES`.
 *
 * Missing raw files are downloaded into `data/raw/` on first run.
 *
 * Run with: `pnpm data`, which also runs scripts/copy-flags.ts afterwards.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Point, Polygon, Position } from "geojson";
import { geoArea, geoBounds, geoContains, geoDistance } from "d3-geo";
import { feature, merge, meshArcs, neighbors } from "topojson-client";
import { topology } from "topojson-server";
import { presimplify, quantile, simplify } from "topojson-simplify";
import type { GeometryCollection, MultiPolygon as TopoMultiPolygon, Objects, Polygon as TopoPolygon, Topology } from "topojson-specification";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW_PATH = join(ROOT, "data/raw/ne_50m_admin_0_map_subunits.geojson");
const RAW_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_map_subunits.geojson";
const PLACES_PATH = join(ROOT, "data/raw/ne_50m_populated_places_simple.geojson");
const PLACES_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_populated_places_simple.geojson";
const OUT_TOPO = join(ROOT, "src/data/world.topo.json");
const OUT_META = join(ROOT, "src/data/territories.json");
const FLAG_SOURCE = join(ROOT, "node_modules/flag-icons/flags/4x3");

const EARTH_RADIUS_KM = 6371;
/** Islands smaller than this are dropped unless they are a territory's main land. */
const MIN_ISLAND_KM2 = 90;
/** Territories whose coasts are this close can attack each other across the sea. */
const SEA_RANGE_KM = 650;
/** Fighter jets strike anything whose outline is this close to land you hold: twice the sea range. */
const AIR_RANGE_KM = 2 * SEA_RANGE_KM;
/**
 * The 44 landlocked UN members and observers (UN-OHRLLS list), plus Kosovo and the
 * Siachen Glacier. Warships can't reach them. Coasts on the Caspian Sea, a lake,
 * don't count: Kazakhstan, Azerbaijan and Turkmenistan stay landlocked.
 */
const LANDLOCKED = new Set([
  // Africa
  "BWA", "BFA", "BDI", "CAF", "TCD", "ETH", "LSO", "MWI", "MLI", "NER", "RWA", "SSD", "SWZ", "UGA", "ZMB", "ZWE",
  // Asia
  "AFG", "ARM", "AZE", "BTN", "KAZ", "KGZ", "LAO", "MNG", "NPL", "TJK", "TKM", "UZB",
  // Europe
  "AND", "AUT", "BLR", "CZE", "HUN", "LIE", "LUX", "MKD", "MDA", "SMR", "SRB", "SVK", "CHE", "VAT", "XKX",
  // South America
  "BOL", "PRY",
  // Unclaimed
  "KAS",
]);
/** Islands with no land border get at least this many sea links, so remote islands are never stranded. */
const MIN_LINKS = 3;
/** Keep this fraction of the most significant points after topology simplification. */
const SIMPLIFY_QUANTILE = 0.3;
/** Territories smaller than this keep every vertex, so micro-states still have a shape to fill with their flag. */
const PROTECT_BELOW_KM2 = 2500;
const QUANTIZATION = 1e5;
/**
 * Cities kept per territory: the capital plus the most populous, up to this many.
 * Income is per city, so the cap stops China or the United States (60+ places in
 * Natural Earth) from out-earning a whole continent while still letting giants lead.
 */
const MAX_CITIES = 12;
/** A coastal city just outside the simplified-away shoreline still belongs to the nearest land within this range. */
const CITY_SNAP_KM = 40;
/** Places closer than this to a city already kept are the same city on the map (Delhi and New Delhi). */
const CITY_MERGE_KM = 15;

/**
 * Hand-checked capitals Natural Earth's 1:50m places lack, as [name, longitude, latitude].
 * Checked against each government's own seat; added only where no place exists.
 */
const MISSING_CAPITALS: Readonly<Record<string, readonly [string, number, number]>> = {
  FRO: ["Tórshavn", -6.772, 62.009],
  NRU: ["Yaren", 166.920, -0.547],
};

/** Where Natural Earth lists several capitals, the one the country names as its capital. */
const CAPITAL_CHOICE: Readonly<Record<string, string>> = {
  ZAF: "Pretoria",
  CIV: "Yamoussoukro",
  BOL: "Sucre",
  MMR: "Naypyidaw",
  // Gaza City is larger, but Ramallah is the seat of government.
  PSE: "Ramallah",
};

/** Natural Earth place classes, strongest claim to "capital" first. */
const CAPITAL_CLASSES = ["Admin-0 capital", "Admin-0 capital alt", "Admin-0 region capital"] as const;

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

interface PlaceProperties {
  name: string;
  featurecla: string;
  adm0_a3: string;
  pop_max: number;
  longitude: number;
  latitude: number;
}

interface CityRecord {
  name: string;
  lon: number;
  lat: number;
  isCapital: boolean;
}

interface TerritoryRecord {
  id: string;
  name: string;
  flag: string | null;
  continent: string;
  playable: boolean;
  areaKm2: number;
  population: number;
  label: [number, number];
  /** No sea coast: warships can't attack it, and it launches no fleets. */
  landlocked: boolean;
  land: string[];
  sea: string[];
  /** Within `AIR_RANGE_KM` but not a land or sea neighbour: only jets reach these. */
  air: string[];
  cities: CityRecord[];
}

/** Read a raw Natural Earth file, downloading it into `data/raw/` the first time. */
async function loadGeoJson<G extends Geometry, P>(path: string, url: string): Promise<FeatureCollection<G, P>> {
  if (!existsSync(path)) {
    console.log(`downloading ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Download failed (${response.status}) for ${url}`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, await response.text());
  }
  return JSON.parse(readFileSync(path, "utf8")) as FeatureCollection<G, P>;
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

async function main(): Promise<void> {
  const raw = await loadGeoJson<Polygon | MultiPolygon, RawProperties>(RAW_PATH, RAW_URL);
  const places = await loadGeoJson<Point, PlaceProperties>(PLACES_PATH, PLACES_URL);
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
      landlocked: LANDLOCKED.has(id),
      land: [],
      sea: [],
      air: [],
      cities: [],
    });
  }
  assignCities(records, mergedFeatures, places);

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
  const coastPoints = sampleOutlinePoints(world, true);
  const byId = new Map(records.map((r) => [r.id, r]));
  order.forEach((id, index) => {
    const record = byId.get(id)!;
    record.land = (landNeighbors[index] ?? []).map((n) => order[n]!).sort();
  });
  linkSeaNeighbors(order, coastPoints, byId);
  linkAirNeighbors(order, sampleOutlinePoints(world, false), byId);
  assertConnected(records);
  const unknownLandlocked = [...LANDLOCKED].filter((id) => !byId.has(id));
  if (unknownLandlocked.length > 0) throw new Error(`Unknown landlocked ids: ${unknownLandlocked.join(", ")}`);

  // Flags are copied separately (scripts/copy-flags.ts); just make sure each one exists.
  for (const record of records) {
    if (record.flag && !existsSync(join(FLAG_SOURCE, `${record.flag}.svg`))) throw new Error(`Missing flag ${record.flag} for ${record.id}`);
  }

  mkdirSync(dirname(OUT_TOPO), { recursive: true });
  writeFileSync(OUT_TOPO, JSON.stringify(world));
  writeFileSync(OUT_META, JSON.stringify({ seaRangeKm: SEA_RANGE_KM, airRangeKm: AIR_RANGE_KM, territories: records }, null, 1) + "\n");

  const playableCount = records.filter((r) => r.playable).length;
  console.log(`territories: ${records.length} (playable ${playableCount}, unclaimed ${records.length - playableCount})`);
  console.log(`arcs: ${world.arcs.length}, points: ${world.arcs.reduce((s, a) => s + a.length, 0)}`);
  console.log(`world.topo.json: ${(statSync(OUT_TOPO).size / 1024).toFixed(1)} KB`);
  console.log(`territories.json: ${(statSync(OUT_META).size / 1024).toFixed(1)} KB`);
  console.log(`cities: ${records.reduce((sum, r) => sum + r.cities.length, 0)} (max ${MAX_CITIES} per territory)`);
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

/**
 * Down-sampled outline points per territory, for distance checks. With `coastOnly`, just
 * the coastline (arcs used by a single geometry): land borders never launch a sea crossing.
 */
function sampleOutlinePoints(world: Topology, coastOnly: boolean): Map<string, CoastSample> {
  const samples = new Map<string, CoastSample>();
  const collection = world.objects.territories as GeometryCollection;
  const coastline = new Set(meshArcs(world, collection, (a, b) => a === b).arcs.flat());
  for (const geometry of collection.geometries) {
    const xyz: number[] = [];
    const rings = geometry.type === "Polygon" ? geometry.arcs : geometry.type === "MultiPolygon" ? geometry.arcs.flat() : [];
    for (const ring of rings) {
      for (const arcIndex of ring) {
        const index = arcIndex < 0 ? ~arcIndex : arcIndex;
        if (coastOnly && !coastline.has(index)) continue;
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

/** Everything within `AIR_RANGE_KM` that isn't already a land or sea neighbour. */
function linkAirNeighbors(order: string[], outline: Map<string, CoastSample>, byId: Map<string, TerritoryRecord>): void {
  const air = new Map<string, Set<string>>(order.map((id) => [id, new Set<string>()]));
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      const a = byId.get(order[i]!)!;
      const b = byId.get(order[j]!)!;
      if (a.land.includes(b.id) || a.sea.includes(b.id)) continue;
      const pa = outline.get(a.id)!;
      const pb = outline.get(b.id)!;
      if (!boundsMayBeWithin(pa, pb, AIR_RANGE_KM) || minDistanceKm(pa, pb) > AIR_RANGE_KM) continue;
      air.get(a.id)!.add(b.id);
      air.get(b.id)!.add(a.id);
    }
  }
  for (const id of order) byId.get(id)!.air = [...air.get(id)!].sort();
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

await main();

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

/**
 * Give every territory its cities: each place goes to the territory whose land
 * contains it (point in polygon on the full-precision dissolved shapes), or to the
 * nearest land within `CITY_SNAP_KM` for points on a dropped islet or the shoreline.
 * Then keep the capital plus the most populous, up to `MAX_CITIES`.
 */
function assignCities(
  records: TerritoryRecord[],
  shapes: ReadonlyArray<Feature<MultiPolygon, { id: string }>>,
  places: FeatureCollection<Point, PlaceProperties>,
): void {
  const regions = shapes.map((shape) => {
    // d3-geo wants clockwise exteriors; topojson's merge may hand back the reverse, which reads as "everything but".
    const polygons = shape.geometry.coordinates.map((rings) => (geoArea({ type: "Polygon", coordinates: rings }) > 2 * Math.PI ? rings.map((ring) => [...ring].reverse()) : rings));
    const geometry: MultiPolygon = { type: "MultiPolygon", coordinates: polygons };
    return { id: shape.properties.id, geometry, bounds: geoBounds(geometry) };
  });
  const inBounds = ([lon, lat]: [number, number], [[west, south], [east, north]]: [[number, number], [number, number]]): boolean =>
    lat >= south && lat <= north && (west <= east ? lon >= west && lon <= east : lon >= west || lon <= east);
  const nearestRegion = (point: [number, number], only?: string): { id: string; km: number } | null => {
    let best: { id: string; km: number } | null = null;
    for (const region of regions) {
      if (only && region.id !== only) continue;
      for (const polygon of region.geometry.coordinates) {
        for (const [lon, lat] of polygon[0]!) {
          const km = geoDistance(point, [lon!, lat!]) * EARTH_RADIUS_KM;
          if (!best || km < best.km) best = { id: region.id, km };
        }
      }
    }
    return best;
  };

  const candidates = new Map<string, Array<{ city: CityRecord; rank: number; population: number }>>(records.map((r) => [r.id, []]));
  let snapped = 0;
  let dropped = 0;
  for (const place of places.features) {
    const p = place.properties;
    if (p.featurecla === "Scientific station" || p.featurecla === "Historic place") continue;
    const point: [number, number] = [p.longitude, p.latitude];
    // A country's own capital stays with it: Vatican City and Monaco are smaller than
    // the 1:50m point precision, so their capitals' points land in Italy and France.
    const home = idFor(p.adm0_a3);
    const ownCapital = p.featurecla === "Admin-0 capital" && candidates.has(home) && (nearestRegion(point, home)?.km ?? Infinity) <= CITY_SNAP_KM;
    let id = ownCapital ? home : (regions.find((r) => inBounds(point, r.bounds) && geoContains(r.geometry, point))?.id ?? null);
    if (!id) {
      const nearest = nearestRegion(point);
      if (nearest && nearest.km <= CITY_SNAP_KM) {
        id = nearest.id;
        snapped += 1;
      } else {
        dropped += 1;
        continue;
      }
    }
    const rank = CAPITAL_CLASSES.indexOf(p.featurecla as (typeof CAPITAL_CLASSES)[number]);
    candidates.get(id)!.push({
      city: { name: p.name.replace(/\s+/g, " "), lon: round(p.longitude, 3), lat: round(p.latitude, 3), isCapital: false },
      rank: rank === -1 ? CAPITAL_CLASSES.length : rank,
      population: p.pop_max,
    });
  }

  const problems: string[] = [];
  for (const record of records) {
    const list = candidates.get(record.id)!;
    const missing = MISSING_CAPITALS[record.id];
    if (missing) {
      if (list.some((c) => c.city.name === missing[0])) throw new Error(`${missing[0]} is in Natural Earth now: drop it from MISSING_CAPITALS`);
      list.push({ city: { name: missing[0], lon: missing[1], lat: missing[2], isCapital: false }, rank: -1, population: 0 });
    }
    const chosen = CAPITAL_CHOICE[record.id];
    const capital = chosen
      ? list.find((c) => c.city.name === chosen)
      : [...list].sort((a, b) => a.rank - b.rank || b.population - a.population).find((c) => c.rank < CAPITAL_CLASSES.length);
    if (chosen && !capital) problems.push(`${record.id}: capital ${chosen} is not inside it`);
    else if (record.playable && !capital) problems.push(`${record.id}: no capital, add it to MISSING_CAPITALS`);
    // Unclaimed land without a capital still gets its largest place as its main city.
    const main = capital ?? [...list].sort((a, b) => b.population - a.population)[0];
    if (capital) capital.city.isCapital = true;
    const rest = list.filter((c) => c !== main).sort((a, b) => b.population - a.population);
    const kept: CityRecord[] = [];
    for (const { city } of [...(main ? [main] : []), ...rest]) {
      if (kept.length === MAX_CITIES) break;
      const near = (other: CityRecord): boolean => geoDistance([city.lon, city.lat], [other.lon, other.lat]) * EARTH_RADIUS_KM < CITY_MERGE_KM;
      if (!kept.some(near)) kept.push(city);
    }
    record.cities = kept;
  }
  if (problems.length) throw new Error(`City assignment:\n  ${problems.join("\n  ")}`);
  console.log(`places: ${places.features.length}, snapped to nearby land ${snapped}, outside any territory ${dropped}`);
}
