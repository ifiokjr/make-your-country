import { describe, expect, it } from "vitest";
import { createGame } from "../src/game/game.ts";
import { playOut, type GameOutcome } from "./support/bot.ts";
import { loadRealWorld } from "./support/real-world.ts";

/**
 * Pacing regression guard: whole games at normal balance, a scripted
 * "reasonable player" versus the normal AI, on fixed seeds. The goal is
 * world conquest, every playable country, in roughly 15–25 minutes.
 */
const { world, routing, indexOf } = loadRealWorld();
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
/** Two giants, two mid-sized starts on crowded continents, two micro-states. */
const BIG = ["BRA", "USA"];
const MID = ["FRA", "NGA"];
const SMALL = ["WLS", "FRO"];
const STARTS = [...BIG, ...MID, ...SMALL];
/** Games are cut off here; reaching it counts as a stall. */
const MAX_SECONDS = 40 * 60;
const minutes = (m: number): number => m * 60;

const results = new Map<string, GameOutcome[]>();
for (const id of STARTS) {
  results.set(
    id,
    SEEDS.map((seed) => playOut(createGame({ world, routing, player: indexOf(id), seed }), MAX_SECONDS)),
  );
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function cell(outcome: GameOutcome): string {
  const prefix = outcome.status.kind === "won" ? "" : outcome.status.kind === "lost" ? "lost " : "STALL ";
  return `${prefix}${clock(outcome.seconds)}`.padStart(10);
}

const winSeconds = (ids: readonly string[]): number[] =>
  ids.flatMap((id) => results.get(id)!.filter((o) => o.status.kind === "won").map((o) => o.seconds));

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

console.log(
  [
    `start ${SEEDS.map((s) => `seed ${s}`.padStart(10)).join("")}   median win`,
    ...STARTS.map((id) => `${id.padEnd(5)} ${results.get(id)!.map(cell).join("")}   ${clock(median(winSeconds([id])))}`),
  ].join("\n"),
);

describe("pacing", () => {
  it("never stalls: every game is decided well before the cut-off", () => {
    for (const [id, outcomes] of results) {
      for (const o of outcomes) {
        expect(o.status.kind, id).not.toBe("playing");
        expect(o.seconds, id).toBeLessThan(minutes(30));
      }
    }
  });

  it("lets a reasonable player conquer the world from any start in most games", () => {
    for (const [id, outcomes] of results) {
      const wins = outcomes.filter((o) => o.status.kind === "won").length;
      expect(wins, id).toBeGreaterThanOrEqual(Math.ceil(outcomes.length * 0.75));
    }
  });

  it("takes roughly 15 to 25 minutes to conquer the world", () => {
    const all = winSeconds(STARTS);
    expect(median(all)).toBeGreaterThanOrEqual(minutes(15));
    expect(median(all)).toBeLessThanOrEqual(minutes(25));
    for (const id of STARTS) {
      // Giants may be a little quicker, micro-states a little slower; none trivial or a slog.
      expect(median(winSeconds([id])), id).toBeGreaterThanOrEqual(minutes(11));
      expect(median(winSeconds([id])), id).toBeLessThanOrEqual(minutes(26));
    }
    for (const seconds of all) expect(seconds).toBeGreaterThanOrEqual(minutes(10));
  });

  it("makes small starts harder than big ones", () => {
    expect(median(winSeconds(SMALL))).toBeGreaterThan(median(winSeconds(BIG)));
  });
});
