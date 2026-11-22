import { describe, expect, it } from "vitest";
import { thinkAi } from "../src/game/ai.ts";
import { AI_GRACE_SECONDS, WIN_LAND_SHARE } from "../src/game/balance.ts";
import {
  NEUTRAL,
  canReach,
  createGame,
  defenseOf,
  reachableTargets,
  sendArmy,
  tick,
  type AiThink,
  type GameState,
  type Routing,
} from "../src/game/game.ts";
import { empireTitle } from "../src/game/titles.ts";
import { createWorld, type TerritoryData } from "../src/game/world.ts";

function territory(id: string, areaKm2: number, links: string[], playable = true): TerritoryData {
  return { id, name: id, flag: playable ? id.toLowerCase() : null, continent: "Europe", playable, areaKm2, population: 1e6, label: [0, 0], land: links, sea: [] };
}

/** A — B — C in a line, plus unclaimed U next to A. */
const world = createWorld([
  territory("A", 10_000, ["B", "U"]),
  territory("B", 10_000, ["A", "C"]),
  territory("C", 10_000, ["B"]),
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
  it("deducts the chosen share of troops and refuses unreachable targets", () => {
    const state = newGame();
    const player = state.empires[A]!;
    player.troops = 100;
    expect(sendArmy(state, A, C, 1)).toBeNull();
    const army = sendArmy(state, A, B, 0.5);
    expect(army?.troops).toBe(50);
    expect(player.troops).toBe(50);
    expect(state.events.some((e) => e.type === "launch")).toBe(true);
  });

  it("captures a territory when the army beats its defence, and the capturer can reach further", () => {
    const state = newGame();
    state.empires[A]!.troops = 500;
    state.empires[B]!.troops = 0;
    sendArmy(state, A, B, 1);
    tick(state, 1.01, passiveAi);
    expect(state.owner[B]).toBe(A);
    expect(state.empires[A]!.territories).toContain(B);
    expect(canReach(state, A, C)).toBe(true);
    expect(state.events.some((e) => e.type === "capture" && e.territory === B && e.to === A)).toBe(true);
  });

  it("eliminates an empire that loses its last territory", () => {
    const state = newGame();
    state.empires[A]!.troops = 500;
    state.empires[B]!.troops = 0;
    sendArmy(state, A, B, 1);
    tick(state, 1.01, passiveAi);
    expect(state.empires[B]!.alive).toBe(false);
    expect(state.empires[B]!.eliminatedBy).toBe(A);
  });

  it("is repelled by a stronger defence, which is worn down", () => {
    const state = newGame();
    state.empires[A]!.troops = 10;
    const before = defenseOf(state, B);
    sendArmy(state, A, B, 1);
    tick(state, 1.01, passiveAi);
    expect(state.owner[B]).toBe(B);
    expect(defenseOf(state, B)).toBeLessThan(before);
    expect(state.events.some((e) => e.type === "repelled")).toBe(true);
  });

  it("can conquer unclaimed land", () => {
    const state = newGame();
    state.empires[A]!.troops = 500;
    sendArmy(state, A, U, 1);
    tick(state, 1.01, passiveAi);
    expect(state.owner[U]).toBe(A);
  });
});

describe("game status", () => {
  it("is lost when the player's last territory falls", () => {
    const state = newGame();
    state.empires[B]!.troops = 1000;
    state.empires[A]!.troops = 0;
    sendArmy(state, B, A, 1);
    tick(state, 1.01, passiveAi);
    expect(state.status).toEqual({ kind: "lost", reason: "conquered", by: B });
  });

  it("is won once the player rules the target share of the world's land", () => {
    const state = createGame({ world: giantWorld, routing, player: G, seed: 1 });
    expect(state.empires[G]!.areaKm2 / giantWorld.totalAreaKm2).toBeGreaterThan(WIN_LAND_SHARE);
    tick(state, 0.1, passiveAi);
    expect(state.status).toEqual({ kind: "won" });
  });

  it("is lost if an AI empire reaches the target share first", () => {
    const state = createGame({ world: giantWorld, routing, player: A, seed: 1 });
    tick(state, 0.1, passiveAi);
    expect(state.status).toEqual({ kind: "lost", reason: "outpaced", by: G });
  });
});

describe("regeneration", () => {
  it("grows troops with income and caps them", () => {
    const state = newGame();
    const player = state.empires[A]!;
    player.troops = 0;
    tick(state, 1, passiveAi);
    expect(player.troops).toBeCloseTo(player.income, 5);
    for (let i = 0; i < 2000; i++) tick(state, 1, passiveAi);
    expect(player.troops).toBeLessThanOrEqual(player.troopCap + 1e-6);
  });
});

describe("AI", () => {
  it("never attacks the player during the grace period", () => {
    const state = newGame(B);
    for (const e of state.empires) if (e && !e.isPlayer) e.troops = 10_000;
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
