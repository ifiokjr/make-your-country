import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import data from "../src/data/territories.json" with { type: "json" };
import type { TerritoriesFile } from "../src/game/world.ts";

const file: TerritoriesFile = data;
const playable = file.territories.filter((t) => t.playable);
const names = new Set(playable.map((t) => t.name));

describe("country list", () => {
  it("has exactly 199 playable countries", () => {
    expect(playable).toHaveLength(199);
  });

  it("includes the home nations, Ireland, the Faroes, Vatican City and Palestine", () => {
    for (const name of ["England", "Scotland", "Wales", "Northern Ireland", "Ireland", "Faroe Islands", "Vatican City", "Palestine"]) {
      expect(names, name).toContain(name);
    }
  });

  it("does not include the United Kingdom", () => {
    expect(names).not.toContain("United Kingdom");
    expect(playable.map((t) => t.id)).not.toContain("GBR");
  });

  it("has unique ids, a flag file and a known continent for every playable country", () => {
    expect(new Set(playable.map((t) => t.id)).size).toBe(playable.length);
    for (const t of playable) {
      expect(t.flag, t.id).toBeTruthy();
      // public/flags is copied from flag-icons at dev/build time, so check the source.
      expect(existsSync(join(import.meta.dirname, "../node_modules/flag-icons/flags/4x3", `${t.flag}.svg`)), t.id).toBe(true);
      expect(["Africa", "Asia", "Europe", "North America", "South America", "Oceania"]).toContain(t.continent);
    }
  });

  it("keeps Taiwan, Kosovo and Western Sahara as unclaimed, unpickable land", () => {
    const unclaimed = file.territories.filter((t) => !t.playable).map((t) => t.name);
    expect(unclaimed).toEqual(expect.arrayContaining(["Taiwan", "Kosovo", "Western Sahara"]));
    expect(file.territories.find((t) => t.id === "ATA")).toBeUndefined();
  });

  it("lets the Faroe Islands reach Scotland, Norway and Iceland by sea", () => {
    const faroes = file.territories.find((t) => t.id === "FRO");
    expect(faroes?.sea).toEqual(expect.arrayContaining(["SCT", "NOR", "ISL"]));
  });

  it("has symmetric links", () => {
    const byId = new Map(file.territories.map((t) => [t.id, t]));
    for (const t of file.territories) {
      for (const n of [...t.land, ...t.sea]) {
        const other = byId.get(n);
        expect(other, `${t.id} -> ${n}`).toBeDefined();
        expect([...other!.land, ...other!.sea], `${n} -> ${t.id}`).toContain(t.id);
      }
    }
  });
});

describe("cities", () => {
  const byId = new Map(file.territories.map((t) => [t.id, t]));
  const capitalOf = (id: string): string | undefined => byId.get(id)?.cities.find((c) => c.isCapital)?.name;

  it("places the British Isles' and Faroese capitals in the right land, by shape rather than country code", () => {
    const expected: Record<string, string> = { ENG: "London", SCT: "Edinburgh", WLS: "Cardiff", NIR: "Belfast", IRL: "Dublin", FRO: "Tórshavn" };
    for (const [id, capital] of Object.entries(expected)) {
      expect(byId.get(id)!.cities.length, id).toBeGreaterThanOrEqual(1);
      expect(capitalOf(id), id).toBe(capital);
      expect(byId.get(id)!.cities[0]!.name, `${id} lists its capital first`).toBe(capital);
    }
    expect(byId.get("SCT")!.cities.map((c) => c.name)).toContain("Glasgow");
    expect(byId.get("ENG")!.cities.map((c) => c.name)).not.toContain("Cardiff");
  });

  it("gives every playable country exactly one capital, and nobody more than 12 cities", () => {
    for (const t of playable) {
      expect(t.cities.filter((c) => c.isCapital), t.id).toHaveLength(1);
      expect(t.cities.length, t.id).toBeLessThanOrEqual(12);
    }
  });

  it("keeps micro-states' capitals at home and gives unclaimed land its main city", () => {
    expect(capitalOf("VAT")).toBe("Vatican City");
    expect(capitalOf("MCO")).toBe("Monaco");
    expect(byId.get("ITA")!.cities.map((c) => c.name)).not.toContain("Vatican City");
    for (const id of ["TWN", "XKX", "ESH"]) expect(byId.get(id)!.cities.length, id).toBeGreaterThanOrEqual(1);
  });
});
