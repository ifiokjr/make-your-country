import { describe, expect, it } from "vitest";
import data from "../src/data/territories.json" with { type: "json" };
import { thinkAi } from "../src/game/ai.ts";
import { GOLD_PER_CITY, INFANTRY_BATCH, PARATROOPERS_PER_JET, UNIT_COST, incomeOf } from "../src/game/balance.ts";
import { resolveAttack } from "../src/game/combat.ts";
import {
  buyBlock,
  buyUnit,
  buyUnits,
  canReach,
  createGame,
  launchSources,
  planAttack,
  reachOf,
  sendArmy,
  targetsByMode,
  tick,
  type AiThink,
  type GameState,
  type Routing,
} from "../src/game/game.ts";
import { desiredMix, nextPurchase, shopSensibly } from "../src/game/shop.ts";
import { attackPower, noUnits, orderFor, unitsValue, type Units } from "../src/game/units.ts";
import { createWorld, type TerritoryData } from "../src/game/world.ts";

interface Links {
  land?: string[];
  sea?: string[];
  air?: string[];
  landlocked?: boolean;
  cities?: number;
}

function territory(id: string, links: Links): TerritoryData {
  const cities = Array.from({ length: links.cities ?? 1 }, (_, i) => ({ name: `${id} ${i}`, lon: 0, lat: 0, isCapital: i === 0 }));
  return {
    id,
    name: id,
    flag: id.toLowerCase(),
    continent: "Europe",
    playable: true,
    areaKm2: 10_000,
    population: 1e6,
    label: [0, 0],
    landlocked: links.landlocked ?? false,
    land: links.land ?? [],
    sea: links.sea ?? [],
    air: links.air ?? [],
    cities,
  };
}

/**
 * P borders L by land and faces island I across the sea. K is landlocked behind
 * L but sits within P's sea range as the crow flies (a lake shore, say), and F is
 * a far coast only jets reach.
 */
const world = createWorld([
  territory("P", { land: ["L"], sea: ["I", "K"], air: ["F"] }),
  territory("L", { land: ["P", "K"] }),
  territory("I", { sea: ["P"] }),
  territory("K", { land: ["L"], sea: ["P"], landlocked: true }),
  territory("F", { air: ["P"], cities: 12 }),
]);
const [P, L, I, K, F] = [0, 1, 2, 3, 4] as const;

/** Any owned land in range launches; trips are near-instant so garrisons barely refill on the way. */
const routing: Routing = {
  route(state, empire, target, mode) {
    const source = launchSources(state.world, target, mode).find((n) => state.owner[n] === empire);
    return source === undefined ? null : { source, from: [0, 0], to: [1, 0], seconds: TRIP };
  },
};

const TRIP = 0.01;
const ARRIVE = TRIP * 2;

const passiveAi: AiThink = (_state, empire) => {
  if (empire.ai) empire.ai.cooldown = 1;
};

function newGame(): GameState {
  const state = createGame({ world, routing, player: P, seed: 3 });
  for (const e of state.empires) if (e) e.army = noUnits();
  return state;
}

function give(state: GameState, empire: number, units: Partial<Units>): void {
  state.empires[empire]!.army = { ...noUnits(), ...units };
}

/** Land `target` with exactly `defence` and nothing behind it. */
function defend(state: GameState, target: number, defence: number): void {
  state.garrison[target] = defence;
  state.empires[target]!.army = noUnits();
}

describe("prices and income", () => {
  it("charges exactly 10, 2000, 4000 and 4000 gold", () => {
    expect(UNIT_COST).toEqual({ infantry: 10, tank: 2000, ship: 4000, jet: 4000 });
  });

  it("pays 1000 gold per city per second", () => {
    expect(GOLD_PER_CITY).toBe(1000);
    expect(incomeOf(1)).toBe(1000);
    expect(incomeOf(12)).toBe(12_000);
    const state = newGame();
    expect(state.empires[F]!.income).toBe(12_000);
  });
});

describe("the shop", () => {
  it("sells infantry by the hundred and one vehicle per tap", () => {
    const state = newGame();
    const player = state.empires[P]!;
    player.gold = 10_000;
    expect(buyUnit(state, P, "infantry")).toBe(INFANTRY_BATCH);
    expect(player.gold).toBe(10_000 - INFANTRY_BATCH * 10);
    expect(buyUnit(state, P, "tank")).toBe(1);
    expect(buyUnit(state, P, "jet")).toBe(1);
    expect(player.gold).toBe(10_000 - 1000 - 2000 - 4000);
    expect(player.army).toEqual({ infantry: 100, tank: 1, ship: 0, jet: 1 });
  });

  it("only sells what you can afford, and stops at the army cap", () => {
    const state = newGame();
    const player = state.empires[P]!;
    player.gold = 1999;
    expect(buyBlock(state, player, "tank")).toBe("broke");
    expect(buyUnit(state, P, "tank")).toBe(0);
    // Infantry come by the hundred, but a short purse still buys a few.
    expect(buyUnit(state, P, "infantry")).toBe(100);
    player.gold = 550;
    expect(buyUnit(state, P, "infantry")).toBe(55);
    expect(player.gold).toBe(0);
    expect(buyBlock(state, player, "infantry")).toBe("broke");

    player.gold = 1e12;
    buyUnits(state, P, "infantry", 1e12);
    expect(unitsValue(player.army)).toBeLessThanOrEqual(player.armyCap);
    expect(buyBlock(state, player, "tank")).toBe("full");
    expect(buyUnit(state, P, "tank")).toBe(0);
  });
});

describe("tanks", () => {
  it("are worth far more than their price in infantry when attacking over land", () => {
    const tank = attackPower({ ...noUnits(), tank: 1 }, "land");
    const sameGoldOfInfantry = attackPower({ ...noUnits(), infantry: UNIT_COST.tank / UNIT_COST.infantry }, "land");
    expect(tank).toBeGreaterThanOrEqual(2 * sameGoldOfInfantry);
  });

  it("take a land that the same gold in infantry cannot", () => {
    const withTank = newGame();
    give(withTank, P, { tank: 1 });
    defend(withTank, L, 300);
    sendArmy(withTank, P, L, 1);
    tick(withTank, ARRIVE, passiveAi);
    expect(withTank.owner[L]).toBe(P);

    const withInfantry = newGame();
    give(withInfantry, P, { infantry: 200 });
    defend(withInfantry, L, 300);
    sendArmy(withInfantry, P, L, 1);
    tick(withInfantry, ARRIVE, passiveAi);
    expect(withInfantry.owner[L]).toBe(L);
  });

  it("can't cross the sea on their own, only aboard a warship", () => {
    const state = newGame();
    expect(reachOf(state, P, I)).toBe("sea");
    give(state, P, { tank: 3 });
    expect(planAttack(state, P, I, 1)).toEqual({ mode: "sea", problem: "missing-ship" });
    expect(sendArmy(state, P, I, 1)).toBeNull();
    give(state, P, { tank: 3, ship: 1 });
    const plan = planAttack(state, P, I, 1);
    expect("order" in plan && plan.order).toEqual({ infantry: 0, tank: 3, ship: 1, jet: 0 });
  });
});

describe("warships", () => {
  it("lead sea attacks and add to the defence of coastal lands only", () => {
    const state = newGame();
    give(state, P, { ship: 1, infantry: 10 });
    const army = sendArmy(state, P, I, 1);
    expect(army?.mode).toBe("sea");
    expect(attackPower(army!.units, "sea")).toBeGreaterThan(attackPower({ ...noUnits(), infantry: 400 }, "sea"));
    expect(orderFor({ ...noUnits(), ship: 2 }, "land", 1)).toBe("empty");
  });

  it("can't attack a landlocked country", () => {
    const state = newGame();
    expect(launchSources(world, K, "sea")).toEqual([]);
    expect(reachOf(state, P, K)).toBe("air");
    give(state, P, { ship: 5, infantry: 1000, tank: 5 });
    expect(canReach(state, P, K)).toBe(false);
    expect(targetsByMode(state, P).has(K)).toBe(false);
    expect(sendArmy(state, P, K, 1)).toBeNull();
  });

  it("never sail to or from a landlocked country in the shipped data", () => {
    const landlocked = new Set(data.territories.filter((t) => t.landlocked).map((t) => t.id));
    expect(landlocked.has("CHE") && landlocked.has("MNG") && !landlocked.has("FRA")).toBe(true);
    const shipped = createWorld(data.territories);
    for (const t of shipped.territories) {
      for (const source of launchSources(shipped, t.index, "sea")) {
        expect(t.landlocked, t.id).toBe(false);
        expect(shipped.territories[source]!.landlocked, t.id).toBe(false);
      }
    }
  });
});

describe("jets", () => {
  it("reach twice as far as ships, but only once you own one", () => {
    expect(data.airRangeKm).toBe(2 * data.seaRangeKm);
    const state = newGame();
    expect(reachOf(state, P, F)).toBe("air");
    expect(canReach(state, P, F)).toBe(false);
    give(state, P, { tank: 4, ship: 2, infantry: 1000 });
    expect(planAttack(state, P, F, 1)).toEqual({ mode: "air", problem: "missing-jet" });
    give(state, P, { tank: 4, ship: 2, infantry: 1000, jet: 2 });
    expect(canReach(state, P, F)).toBe(true);
    expect(targetsByMode(state, P).get(F)).toBe("air");
  });

  it("carry paratroopers but not tanks or warships", () => {
    const state = newGame();
    give(state, P, { tank: 4, ship: 2, infantry: 1000, jet: 2 });
    const plan = planAttack(state, P, F, 1);
    expect("order" in plan && plan.order).toEqual({ infantry: 2 * PARATROOPERS_PER_JET, tank: 0, ship: 0, jet: 2 });
  });

  it("can't capture alone: a win only shatters the garrison", () => {
    const state = newGame();
    give(state, P, { jet: 2 });
    defend(state, F, 300);
    sendArmy(state, P, F, 1);
    tick(state, ARRIVE, passiveAi);
    expect(state.owner[F]).toBe(F);
    expect(state.garrison[F]).toBeLessThan(1);
    expect(state.empires[P]!.army.jet).toBeGreaterThan(1);
    expect(state.events.some((e) => e.type === "shattered" && e.territory === F)).toBe(true);
  });

  it("capture with even a few paratroopers aboard", () => {
    const state = newGame();
    give(state, P, { jet: 2, infantry: 20 });
    defend(state, F, 300);
    sendArmy(state, P, F, 1);
    tick(state, ARRIVE, passiveAi);
    expect(state.owner[F]).toBe(P);
  });

  it("shatter rather than capture in the pure battle rules too", () => {
    const jetsOnly = resolveAttack({ ...noUnits(), jet: 1 }, "air", 100, 0, 1000, 700);
    expect(jetsOnly.outcome).toBe("shattered");
    expect(jetsOnly.garrison).toBe(0);
    const withTanks = resolveAttack({ ...noUnits(), jet: 1, tank: 1 }, "land", 100, 0, 1000, 700);
    expect(withTanks.outcome).toBe("captured");
    expect(withTanks.garrison).toBeGreaterThanOrEqual(700);
  });
});

describe("shopping sensibly", () => {
  it("wants tanks for land neighbours, warships for islands and jets for far reach", () => {
    const land = desiredMix({ land: 4, sea: 0, air: 0 });
    expect(land.tank).toBeGreaterThan(land.jet);
    expect(land.ship).toBe(0);
    const islands = desiredMix({ land: 0, sea: 3, air: 0 });
    expect(islands.ship).toBeGreaterThan(0);
    expect(nextPurchase(noUnits(), { land: 0, sea: 3, air: 0 })).toBe("ship");
    expect(nextPurchase(noUnits(), { land: 0, sea: 0, air: 2 })).toBe("jet");
    expect(desiredMix({ land: 0, sea: 0, air: 0 })).toEqual({ infantry: 1, tank: 0, ship: 0, jet: 0 });
  });

  it("buys a warship first on an island, and saves up for it rather than settling", () => {
    const state = newGame();
    const island = state.empires[I]!;
    island.gold = 3999;
    expect(shopSensibly(state, I, island.armyCap)).toBe(0);
    expect(island.army).toEqual(noUnits());
    island.gold = 50_000;
    shopSensibly(state, I, island.armyCap);
    expect(island.army.ship).toBeGreaterThanOrEqual(1);
    expect(island.army.infantry).toBeGreaterThan(0);
  });

  it("gives AIs with land borders tanks and infantry, and no warships", () => {
    const state = newGame();
    const inland = state.empires[L]!;
    inland.gold = inland.armyCap;
    shopSensibly(state, L, Infinity);
    expect(inland.army.tank).toBeGreaterThan(0);
    expect(inland.army.infantry).toBeGreaterThan(0);
    expect(inland.army.ship).toBe(0);
  });

  it("is how AIs shop in a real game: every type shows up somewhere", () => {
    const state = createGame({ world: createWorld(data.territories), routing, player: null, seed: 5 });
    for (let t = 0; t < 120; t += 0.5) {
      tick(state, 0.5, thinkAi);
      state.events.length = 0;
    }
    const totals = noUnits();
    for (const e of state.empires) if (e?.alive) for (const kind of ["infantry", "tank", "ship", "jet"] as const) totals[kind] += e.army[kind];
    expect(totals.infantry).toBeGreaterThan(0);
    expect(totals.tank).toBeGreaterThan(0);
    expect(totals.ship).toBeGreaterThan(0);
    expect(totals.jet).toBeGreaterThan(0);
    // Landlocked empires never buy warships: they could never use them.
    for (const e of state.empires) if (e?.alive && e.territories.every((t) => state.world.territories[t]!.landlocked)) expect(e.army.ship, state.world.territories[e.index]!.id).toBe(0);
  });
});
