import { garrisonCapOf, weightOf } from "./balance.ts";

export const CONTINENTS = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"] as const;
export type Continent = (typeof CONTINENTS)[number];

export interface City {
  name: string;
  /** [longitude, latitude]. */
  lonLat: readonly [number, number];
  isCapital: boolean;
}

/** One city as stored in `src/data/territories.json`. */
export interface CityData {
  name: string;
  lon: number;
  lat: number;
  isCapital: boolean;
}

/** One entry of `src/data/territories.json`. */
export interface TerritoryData {
  id: string;
  name: string;
  /** flag-icons code, `null` for unclaimed land. */
  flag: string | null;
  continent: string;
  playable: boolean;
  areaKm2: number;
  population: number;
  /** Label anchor, [longitude, latitude]. */
  label: number[];
  /** No sea coast: warships can't attack it or sail from it. */
  landlocked: boolean;
  land: string[];
  sea: string[];
  /** Within jet range but not a land or sea neighbour. */
  air: string[];
  /** Capital first, then by population. Every playable territory has at least its capital. */
  cities: CityData[];
}

export interface TerritoriesFile {
  seaRangeKm: number;
  airRangeKm: number;
  territories: TerritoryData[];
}

export interface Territory {
  index: number;
  id: string;
  name: string;
  flag: string | null;
  continent: Continent;
  playable: boolean;
  areaKm2: number;
  population: number;
  label: readonly [number, number];
  /** Strength score derived from area and population. */
  weight: number;
  /** Each one earns its owner money; capital first. */
  cities: readonly City[];
  /** Maximum local garrison. */
  garrisonCap: number;
  /** No sea coast: warships can't attack it or sail from it, nor guard it. */
  landlocked: boolean;
  /** Land and sea neighbours. */
  links: readonly number[];
  landLinks: readonly number[];
  seaLinks: readonly number[];
  /** Further lands only jets reach (within air range, not a land or sea neighbour). */
  airLinks: readonly number[];
}

export interface World {
  territories: readonly Territory[];
  byId: ReadonlyMap<string, number>;
  totalAreaKm2: number;
  /** Countries you must rule to win (unclaimed land is optional). */
  playableCount: number;
}

function isContinent(value: string): value is Continent {
  return (CONTINENTS as readonly string[]).includes(value);
}

export function createWorld(data: readonly TerritoryData[]): World {
  const byId = new Map(data.map((t, index) => [t.id, index]));
  const indexOf = (id: string): number => {
    const index = byId.get(id);
    if (index === undefined) throw new Error(`Unknown territory link ${id}`);
    return index;
  };
  const territories = data.map((t, index): Territory => {
    if (!isContinent(t.continent)) throw new Error(`Unknown continent ${t.continent} for ${t.id}`);
    const [lon, lat] = t.label;
    if (lon === undefined || lat === undefined) throw new Error(`Bad label for ${t.id}`);
    const weight = weightOf(t.areaKm2, t.population);
    const landLinks = t.land.map(indexOf);
    const seaLinks = t.sea.map(indexOf);
    return {
      index,
      id: t.id,
      name: t.name,
      flag: t.flag,
      continent: t.continent,
      playable: t.playable,
      areaKm2: t.areaKm2,
      population: t.population,
      label: [lon, lat],
      weight,
      cities: t.cities.map((c) => ({ name: c.name, lonLat: [c.lon, c.lat], isCapital: c.isCapital })),
      garrisonCap: garrisonCapOf(weight, t.areaKm2),
      landlocked: t.landlocked,
      landLinks,
      seaLinks,
      airLinks: t.air.map(indexOf),
      links: [...landLinks, ...seaLinks],
    };
  });
  return {
    territories,
    byId,
    totalAreaKm2: territories.reduce((sum, t) => sum + t.areaKm2, 0),
    playableCount: territories.filter((t) => t.playable).length,
  };
}
