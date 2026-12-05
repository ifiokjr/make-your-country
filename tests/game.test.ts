import { describe, expect, it } from "vitest";
import { thinkAi } from "../src/game/ai.ts";
import { AI_GRACE_SECONDS, GOLD_PER_CITY, MORALE_GARRISON_FLOOR, MORALE_LEADER_SHARE } from "../src/game/balance.ts";
import {
  NEUTRAL,
  canReach,
  createGame,
  defenseOf,
  moraleLeader,
  reachableTargets,
  sendArmy,
  tick,
  transferTerritory,
  type AiThink,
  type GameState,
  type Routing,
} from "../src/game/game.ts";
import { empireTitle } from "../src/game/titles.ts";
import { noUnits } from "../src/game/units.ts";
import { createWorld, type TerritoryData } from "../src/game/world.ts";

function territory(id: string, areaKm2: number, links: string[], playable = true, cityCount = 1): TerritoryData {
  const cities = Array.from({ length: cityCount }, (_, i) => ({ name: `${id} city ${i + 1}`, lon: 0, lat: 0, isCapital: i === 0 }));
  return { id, name: id, flag: playable ? id.toLowerCase() : null, continent: "Europe", playable, areaKm2, population: 1e6, label: [0, 0], landlocked: false, land: links, sea: [], air: [], cities };
}

/** A — B — C in a line, plus unclaimed U next to A. B is a three-city land, C a twelve-city one. */
const world = createWorld([
  territory("A", 10_000, ["B", "U"]),
  territory("B", 10_000, ["A", "C"], true, 3),
  territory("C", 10_000, ["B"], true, 12),
  territory("U", 5_000, ["A"], false),
]);
/** The same, plus a giant G next to C that alone exceeds the winning share. */
const giantWorld = createWorld([
  territory("A", 10_000, ["B", "U"]),
  territory("B", 10_000, ["A", "C"]),
  territory("C", 10_000, ["B", "G"]),
  territory("U", 5_000, ["A"], false),
  territory("G", 1_000_000, ["C"]),
]);
const [A, B, C, U, G] = [0, 1, 2, 3, 4] as const;

const routing: Routing = {
  route(state, empire, target) {
    const source = state.world.territories[target]!.links.find((n) => state.owner[n] === empire);
    return source === undefined ? null : { source, from: [0, 0], to: [1, 0], seconds: 1 };
  },
};

const passiveAi: AiThink = (_state, empire) => {
  if (empire.ai) empire.ai.cooldown = 1;
};

function newGame(player: number | null = A): GameState {
  return createGame({ world, routing, player, seed: 7 });
}

/** Give an empire exactly this many infantry and nothing else. */
function setInfantry(state: GameState, empire: number, infantry: number): void {
  state.empires[empire]!.army = { ...noUnits(), infantry };
}

describe("ownership and reach", () => {
  it("starts every playable territory as its own empire and unclaimed land as neutral", () => {
    const state = newGame();
    expect(Array.from(state.owner)).toEqual([A, B, C, NEUTRAL]);
    expect(state.empires[U]).toBeNull();
    expect(state.empires[A]?.isPlayer).toBe(true);
  });

  it("only lets an empire reach linked territories it does not own", () => {
    const state = newGame();
    expect(canReach(state, A, B)).toBe(true);
    expect(canReach(state, A, U)).toBe(true);
    expect(canReach(state, A, C)).toBe(false);
    expect(canReach(state, A, A)).toBe(false);
    expect([...reachableTargets(state, A)].sort()).toEqual([B, U]);
  });
});

describe("sending armies", () => {
  it("deducts the chosen share of the army and refuses unreachable targets", () => {
    const state = newGame();
    const player = state.empires[A]!;
    setInfantry(state, A, 100);
    expect(sendArmy(state, A, C, 1)).toBeNull();
    const army = sendArmy(state, A, B, 0.5);
    expect(army?.units.infantry).toBe(50);
    expect(army?.mode).toBe("land");
    expect(player.army.infantry).toBe(50);
    expect(state.events.some((e) => e.type === "launch")).toBe(true);
  });

  it("captures a territory when the army beats its defence, and the capturer can reach further", () => {
    const state = newGame();
    setInfantry(state, A, 1e5);
    setInfantry(state, B, 0);
    sendArmy(state, A, B, 1);
    tick(state, 1.01, passiveAi);
    expect(state.owner[B]).toBe(A);
    expect(state.empires[A]!.territories).toContain(B);
    expect(canReach(state, A, C)).toBe(true);
    expect(state.events.some((e) => e.type === "capture" && e.territory === B && e.to === A)).toBe(true);
  });

  it("eliminates an empire that loses its last territory", () => {
    const state = newGame();
    setInfantry(state, A, 1e5);
    setInfantry(state, B, 0);
    sendArmy(state, A, B, 1);
    tick(state, 1.01, passiveAi);
    expect(state.empires[B]!.alive).toBe(false);
    expect(state.empires[B]!.eliminatedBy).toBe(A);
  });

  it("is repelled by a stronger defence, which is worn down", () => {
    const state = newGame();
    setInfantry(state, A, 10);
    const before = defenseOf(state, B);
    sendArmy(state, A, B, 1);
    tick(state, 1.01, passiveAi);
    expect(state.owner[B]).toBe(B);
    expect(defenseOf(state, B)).toBeLessThan(before);
    expect(state.events.some((e) => e.type === "repelled")).toBe(true);
  });

  it("can conquer unclaimed land", () => {
    const state = newGame();
    setInfantry(state, A, 1e5);
    sendArmy(state, A, U, 1);
    tick(state, 1.01, passiveAi);
    expect(state.owner[U]).toBe(A);
  });
});

describe("game status", () => {
  it("is lost when the player's last territory falls", () => {
    const state = newGame();
    setInfantry(state, B, 1e5);
    setInfantry(state, A, 0);
    sendArmy(state, B, A, 1);
    tick(state, 1.01, passiveAi);
    expect(state.status).toEqual({ kind: "lost", by: B });
  });

  it("is won by ruling every playable country; unclaimed land is optional", () => {
    const state = newGame();
    const player = state.empires[A]!;
    setInfantry(state, A, 1e5);
    for (const target of [B, C]) {
      setInfantry(state, target, 0);
      sendArmy(state, A, target, 1);
      tick(state, 1.01, passiveAi);
      if (target === B) expect(state.status).toEqual({ kind: "playing" });
    }
    expect(state.owner[U]).toBe(NEUTRAL);
    expect(player.countries).toBe(world.playableCount);
    expect(state.status).toEqual({ kind: "won" });
  });

  it("does not end just because an AI rules most of the world: only falling loses", () => {
    const state = createGame({ world: giantWorld, routing, player: A, seed: 1 });
    expect(state.empires[G]!.areaKm2 / giantWorld.totalAreaKm2).toBeGreaterThan(MORALE_LEADER_SHARE);
    for (let i = 0; i < 20; i++) tick(state, 0.5, passiveAi);
    expect(state.status).toEqual({ kind: "playing" });
  });

  it("demoralises everyone but the leader and the player once one empire holds most of the land", () => {
    const state = createGame({ world: giantWorld, routing, player: A, seed: 1 });
    expect(moraleLeader(state)).toBe(G);
    for (let i = 0; i < 600; i++) tick(state, 0.5, passiveAi);
    const capOf = (t: number): number => giantWorld.territories[t]!.garrisonCap;
    expect(state.garrison[B]).toBeCloseTo(capOf(B) * MORALE_GARRISON_FLOOR, 5);
    expect(state.garrison[U]).toBeCloseTo(capOf(U) * MORALE_GARRISON_FLOOR, 5);
    expect(state.garrison[A]).toBeCloseTo(capOf(A), 5);
    expect(state.garrison[G]).toBeCloseTo(capOf(G), 5);
  });

  it("also demoralises the world when one empire rules most of its countries, whatever their size", () => {
    const state = newGame();
    expect(moraleLeader(state)).toBeNull();
    transferTerritory(state, B, C);
    // Two of three countries but only 20,000 of 35,000 km²: dominant by count, not by land.
    expect(state.empires[C]!.areaKm2 / world.totalAreaKm2).toBeLessThan(MORALE_LEADER_SHARE);
    expect(moraleLeader(state)).toBe(C);
  });
});

describe("economy", () => {
  it("earns 1000 gold a second per city: 12 cities earn 12,000", () => {
    const state = newGame();
    const one = state.empires[A]!;
    const twelve = state.empires[C]!;
    expect([one.cities, twelve.cities]).toEqual([1, 12]);
    expect(one.income).toBe(GOLD_PER_CITY);
    expect(twelve.income).toBe(12_000);
    one.gold = 0;
    twelve.gold = 0;
    tick(state, 10, passiveAi);
    expect(one.gold).toBeCloseTo(10_000, 5);
    expect(twelve.gold).toBeCloseTo(120_000, 5);
  });

  it("never grows an army on its own: only the shop does", () => {
    const state = newGame();
    const player = state.empires[A]!;
    player.army = noUnits();
    for (let i = 0; i < 100; i++) tick(state, 1, passiveAi);
    expect(player.army).toEqual(noUnits());
    expect(player.gold).toBeGreaterThan(0);
  });

  it("hands a captured land's cities, and their income, to the capturer", () => {
    const state = newGame();
    const player = state.empires[A]!;
    const defender = state.empires[B]!;
    expect([player.cities, defender.cities]).toEqual([1, 3]);
    setInfantry(state, A, 1e5);
    setInfantry(state, B, 0);
    sendArmy(state, A, B, 1);
    tick(state, 1.01, passiveAi);
    expect(state.owner[B]).toBe(A);
    expect(player.cities).toBe(4);
    expect(player.income).toBe(4 * GOLD_PER_CITY);
    expect(defender.cities).toBe(0);
    expect(defender.income).toBe(0);
  });
});

describe("AI", () => {
  it("never attacks the player during the grace period", () => {
    const state = newGame(B);
    for (const e of state.empires) if (e && !e.isPlayer) e.army = { ...noUnits(), infantry: 1e6, tank: 100 };
    for (let t = 0; t < AI_GRACE_SECONDS - 1; t += 0.5) {
      for (const e of state.empires) if (e?.ai) e.ai.aggression = 1;
      tick(state, 0.5, thinkAi);
      if (state.status.kind !== "playing") break;
    }
    expect(state.events.filter((e) => e.type === "launch" && e.army.target === B)).toHaveLength(0);
  });

  it("expands into weaker neighbours", () => {
    const state = createGame({ world, routing, player: null, seed: 3 });
    for (const e of state.empires) if (e?.ai) e.ai.aggression = 1;
    for (let t = 0; t < 120; t += 0.25) tick(state, 0.25, thinkAi);
    expect(state.events.some((e) => e.type === "capture")).toBe(true);
  });
});

describe("titles", () => {
  it("grows from nation to kingdom to empire", () => {
    expect(empireTitle("WLS", "Wales", 1, 0)).toBe("Wales");
    expect(empireTitle("WLS", "Wales", 3, 0.01)).toBe("Kingdom of Wales");
    expect(empireTitle("WLS", "Wales", 6, 0.02)).toBe("Welsh Empire");
    expect(empireTitle("WLS", "Wales", 20, 0.2)).toBe("Great Welsh Empire");
    expect(empireTitle("NLD", "Netherlands", 2, 0)).toBe("Kingdom of the Netherlands");
  });
});
