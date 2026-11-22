import { garrisonCapOf, incomeOf, weightOf } from "./balance.ts";

export const CONTINENTS = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"] as const;
export type Continent = (typeof CONTINENTS)[number];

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
  land: string[];
  sea: string[];
}

export interface TerritoriesFile {
  seaRangeKm: number;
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
  /** Troops per second this territory adds to its owner. */
  income: number;
  /** Maximum local garrison. */
  garrisonCap: number;
  /** Indices of territories reachable from here (land borders and short sea hops). */
  links: readonly number[];
  landLinks: readonly number[];
}

export interface World {
  territories: readonly Territory[];
  byId: ReadonlyMap<string, number>;
  totalAreaKm2: number;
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
      income: incomeOf(weight),
      garrisonCap: garrisonCapOf(weight),
      landLinks,
      links: [...landLinks, ...t.sea.map(indexOf)],
    };
  });
  return { territories, byId, totalAreaKm2: territories.reduce((sum, t) => sum + t.areaKm2, 0) };
}
