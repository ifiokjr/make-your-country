import { describe, expect, it } from "vitest";
import { thinkAi } from "../src/game/ai.ts";
import { createGame, sendArmy, tick, type GameState } from "../src/game/game.ts";
import { SAVE_VERSION, parseSave, restoreGame, serializeGame } from "../src/game/save.ts";
import { loadRealWorld } from "./support/real-world.ts";

const { world, routing, indexOf } = loadRealWorld();

function advance(state: GameState, seconds: number): void {
  for (let t = 0; t < seconds; t += 0.1) {
    tick(state, 0.1, thinkAi);
    state.events.length = 0;
  }
}

function midGame(): GameState {
  const state = createGame({ world, routing, player: indexOf("WLS"), seed: 7 });
  advance(state, 30);
  sendArmy(state, indexOf("WLS"), indexOf("ENG"), 1);
  advance(state, 0.3);
  return state;
}

/** What a JSON round trip through localStorage would hand back. */
function throughJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

describe("save and continue", () => {
  it("restores a game that then plays on exactly like the original", () => {
    const original = midGame();
    expect(original.armies.length).toBeGreaterThan(0);
    const data = parseSave(throughJson(serializeGame(original, 1)), world);
    expect(data).not.toBeNull();
    const restored = restoreGame(data!, world, routing);
    expect(restored).not.toBeNull();

    advance(original, 60);
    advance(restored!, 60);
    expect(Array.from(restored!.owner)).toEqual(Array.from(original.owner));
    const wales = indexOf("WLS");
    expect(restored!.empires[wales]!.army).toEqual(original.empires[wales]!.army);
    expect(restored!.empires[wales]!.gold).toBeCloseTo(original.empires[wales]!.gold, 6);
    expect(restored!.time).toBeCloseTo(original.time, 6);
  });

  it("does not save attract-mode or finished games", () => {
    expect(serializeGame(createGame({ world, routing, player: null, seed: 1 }), 0)).toBeNull();
    const finished = midGame();
    finished.status = { kind: "won" };
    expect(serializeGame(finished, 0)).toBeNull();
  });

  it("ignores saves from before the unit economy", () => {
    expect(SAVE_VERSION).toBe(3);
    const good = throughJson(serializeGame(midGame(), 1));
    if (typeof good !== "object" || good === null) throw new Error("bad fixture");
    expect(parseSave({ ...good, version: 2 }, world)).toBeNull();
  });

  it("ignores saves it cannot read", () => {
    const good = throughJson(serializeGame(midGame(), 1));
    if (typeof good !== "object" || good === null) throw new Error("bad fixture");
    expect(parseSave(null, world)).toBeNull();
    expect(parseSave("not a save", world)).toBeNull();
    expect(parseSave({ ...good, version: SAVE_VERSION + 1 }, world)).toBeNull();
    expect(parseSave({ ...good, world: "199:other-map" }, world)).toBeNull();
    expect(parseSave({ ...good, owner: [1, 2, 3] }, world)).toBeNull();
    expect(parseSave({ ...good, player: 9999 }, world)).toBeNull();
    expect(parseSave({ ...good, armies: [{ id: 1 }] }, world)).toBeNull();
  });

  it("rejects internally inconsistent saves", () => {
    const data = parseSave(throughJson(serializeGame(midGame(), 1)), world)!;
    const england = indexOf("ENG");
    // Claim England belongs to Wales without Wales listing it.
    const corrupt = { ...data, owner: data.owner.map((o, i) => (i === england ? indexOf("WLS") : o)) };
    expect(restoreGame(corrupt, world, routing)).toBeNull();
  });
});
