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
      expect(existsSync(join(import.meta.dirname, "../public/flags", `${t.flag}.svg`)), t.id).toBe(true);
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
