import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { thinkAi } from "../src/game/ai.ts";
import { FORMED_INCOME_BONUS } from "../src/game/balance.ts";
import {
  HISTORIC_EMPIRES,
  canForm,
  empireName,
  flagKeyOf,
  formEmpire,
  formableEmpires,
  historicById,
} from "../src/game/empires.ts";
import { createGame, transferTerritory, type GameState } from "../src/game/game.ts";
import { loadRealWorld } from "./support/real-world.ts";

const { world, routing, indexOf } = loadRealWorld();

function game(player: string): GameState {
  return createGame({ world, routing, player: indexOf(player), seed: 1 });
}

function grant(state: GameState, empire: string, ids: readonly string[]): void {
  for (const id of ids) if (state.owner[indexOf(id)] !== indexOf(empire)) transferTerritory(state, indexOf(id), indexOf(empire));
}

describe("historical empire list", () => {
  it("has 12 to 15 empires, each with 3 to 8 real core lands and a flag", () => {
    expect(HISTORIC_EMPIRES.length).toBeGreaterThanOrEqual(12);
    expect(HISTORIC_EMPIRES.length).toBeLessThanOrEqual(15);
    expect(new Set(HISTORIC_EMPIRES.map((h) => h.id)).size).toBe(HISTORIC_EMPIRES.length);
    for (const h of HISTORIC_EMPIRES) {
      expect(h.cores.length, h.id).toBeGreaterThanOrEqual(3);
      expect(h.cores.length, h.id).toBeLessThanOrEqual(8);
      for (const id of h.cores) expect(world.byId.has(id), `${h.id} core ${id}`).toBe(true);
      if (h.requires !== null) expect(historicById.has(h.requires), h.id).toBe(true);
      expect(existsSync(join(import.meta.dirname, "../public/empire-flags", `${h.id}.svg`)), `${h.id} flag`).toBe(true);
    }
  });

  it("contains no Nazi or Third Reich empire, and no Reich war flag or Rising Sun", () => {
    const banned = /nazi|third[\s-]*reich|dritte|reichs?kriegsflagge|reich|swastika|hakenkreuz|rising[\s-]*sun|kyokujitsu/i;
    for (const h of HISTORIC_EMPIRES) {
      expect(h.id, h.id).not.toMatch(banned);
      expect(h.name, h.id).not.toMatch(banned);
    }
  });
});

describe("forming an empire", () => {
  it("becomes possible exactly when every core land is owned", () => {
    const state = game("WLS");
    const uk = historicById.get("united-kingdom")!;
    grant(state, "WLS", ["ENG", "SCT"]);
    expect(canForm(state, indexOf("WLS"), uk)).toBe(false);
    expect(formEmpire(state, indexOf("WLS"), uk.id)).toBe(false);
    grant(state, "WLS", ["NIR"]);
    expect(formableEmpires(state, indexOf("WLS")).map((h) => h.id)).toEqual(["united-kingdom"]);
  });

  it("swaps the flag and title, adds the income bonus, and announces it", () => {
    const state = game("WLS");
    const wales = state.empires[indexOf("WLS")]!;
    grant(state, "WLS", ["ENG", "SCT", "NIR"]);
    const before = wales.income;
    expect(flagKeyOf(state, wales.index)).toBe("gb-wls");
    expect(formEmpire(state, wales.index, "united-kingdom")).toBe(true);
    expect(flagKeyOf(state, wales.index)).toBe("empire/united-kingdom");
    expect(empireName(state, wales.index)).toBe("United Kingdom");
    expect(wales.income).toBeCloseTo(before * (1 + FORMED_INCOME_BONUS), 6);
    expect(state.events).toContainEqual({ type: "formed", empire: wales.index, historic: "united-kingdom" });
  });

  it("happens once per game: nobody can form it again", () => {
    const state = game("WLS");
    grant(state, "WLS", ["ENG", "SCT", "NIR"]);
    formEmpire(state, indexOf("WLS"), "united-kingdom");
    // Scotland's last land falls back to a revived rival… it still cannot be re-formed.
    grant(state, "IRL", ["ENG", "SCT", "WLS", "NIR"]);
    expect(canForm(state, indexOf("IRL"), historicById.get("united-kingdom")!)).toBe(false);
  });

  it("chains: the British Empire needs the United Kingdom formed first", () => {
    const state = game("WLS");
    const british = historicById.get("british-empire")!;
    grant(state, "WLS", ["ENG", "SCT", "NIR", ...british.cores]);
    expect(canForm(state, indexOf("WLS"), british)).toBe(false);
    formEmpire(state, indexOf("WLS"), "united-kingdom");
    expect(canForm(state, indexOf("WLS"), british)).toBe(true);
    formEmpire(state, indexOf("WLS"), "british-empire");
    const wales = state.empires[indexOf("WLS")]!;
    expect(empireName(state, wales.index)).toBe("British Empire");
    expect(flagKeyOf(state, wales.index)).toBe("empire/british-empire");
    expect(wales.formed).toEqual(["united-kingdom", "british-empire"]);
  });

  it("is something AIs do too", () => {
    const state = game("WLS");
    const italy = state.empires[indexOf("ITA")]!;
    grant(state, "ITA", historicById.get("roman-empire")!.cores);
    thinkAi(state, italy);
    expect(italy.formed).toEqual(["roman-empire"]);
    expect(empireName(state, italy.index)).toBe("Roman Empire");
  });
});
