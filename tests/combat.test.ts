import { describe, expect, it } from "vitest";
import { resolveBattle } from "../src/game/combat.ts";

describe("resolveBattle", () => {
  it("captures when attackers strictly outnumber the defence", () => {
    const result = resolveBattle(100, 30, 20, 40);
    expect(result.captured).toBe(true);
    expect(result.garrison).toBe(40);
    expect(result.attackerRefund).toBe(10);
    expect(result.defenderPoolLoss).toBe(20);
  });

  it("holds on a tie", () => {
    const result = resolveBattle(50, 30, 20, 40);
    expect(result.captured).toBe(false);
    expect(result.garrison).toBeCloseTo(0);
    expect(result.defenderPoolLoss).toBeCloseTo(20);
  });

  it("wears down garrison and reinforcements proportionally on a failed attack", () => {
    const result = resolveBattle(30, 60, 20, 80);
    expect(result.captured).toBe(false);
    expect(result.garrison).toBeCloseTo(60 - 30 * 0.75);
    expect(result.defenderPoolLoss).toBeCloseTo(30 * 0.25);
    expect(result.attackerRefund).toBe(0);
  });

  it("always leaves at least one troop in a captured territory", () => {
    const result = resolveBattle(10.2, 10, 0, 50);
    expect(result.captured).toBe(true);
    expect(result.garrison).toBe(1);
  });
});
