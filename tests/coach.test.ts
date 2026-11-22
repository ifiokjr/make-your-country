import { describe, expect, it } from "vitest";
import { nextCoachStep, type CoachSignals } from "../src/ui/coach.ts";

const idle: CoachSignals = { elapsed: 0, acknowledged: false, targetSelected: false, captured: false };

describe("first-game coach marks", () => {
  it("moves from 'you' to 'target' when acknowledged or after a few seconds", () => {
    expect(nextCoachStep("you", idle)).toBe("you");
    expect(nextCoachStep("you", { ...idle, acknowledged: true })).toBe("target");
    expect(nextCoachStep("you", { ...idle, elapsed: 6 })).toBe("target");
  });

  it("asks for an attack once a target is picked, and steps back if it is cleared", () => {
    expect(nextCoachStep("target", idle)).toBe("target");
    expect(nextCoachStep("target", { ...idle, targetSelected: true })).toBe("attack");
    expect(nextCoachStep("attack", { ...idle, targetSelected: true })).toBe("attack");
    expect(nextCoachStep("attack", idle)).toBe("target");
  });

  it("finishes on the first capture from any step, and stays finished", () => {
    for (const step of ["you", "target", "attack"] as const) expect(nextCoachStep(step, { ...idle, captured: true })).toBe("done");
    expect(nextCoachStep("done", { ...idle, targetSelected: true })).toBe("done");
  });
});
