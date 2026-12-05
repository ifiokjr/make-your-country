import { describe, expect, it } from "vitest";
import { createGame, reachableTargets } from "../src/game/game.ts";
import {
  BUTTON_REPEAT_INTERVAL,
  PAD_BUTTONS,
  PadReader,
  REPEAT_DELAY,
  REPEAT_INTERVAL,
  applyDeadzone,
  cycleByDistance,
  cycleStrength,
  cycleUnit,
  pickBoxInDirection,
  pickInDirection,
  stepStrength,
  type Box,
  type PadButton,
  type PadSnapshot,
} from "../src/input/gamepad.ts";
import { loadRealWorld } from "./support/real-world.ts";

function pad(held: PadButton[] = [], axes: number[] = [0, 0, 0, 0], triggers: [number, number] = [0, 0]): PadSnapshot {
  return {
    buttons: PAD_BUTTONS.map((name, i) => {
      const value = i === 6 ? triggers[0] : i === 7 ? triggers[1] : held.includes(name) ? 1 : 0;
      return { value, pressed: value >= 0.5 };
    }),
    axes,
  };
}

describe("deadzone", () => {
  it("ignores small stick drift and rescales the rest radially", () => {
    expect(applyDeadzone(0.1, 0.15)).toEqual([0, 0]);
    const [x, y] = applyDeadzone(1, 0);
    expect(x).toBeCloseTo(1);
    expect(y).toBe(0);
    const [hx] = applyDeadzone(0.6, 0);
    expect(hx).toBeCloseTo(0.5);
    // Diagonal drift just past the radius is tiny but keeps its direction.
    const [dx, dy] = applyDeadzone(0.15, 0.15);
    expect(dx).toBeGreaterThan(0);
    expect(dx).toBeCloseTo(dy);
  });
});

describe("buttons", () => {
  it("fires a press once on the way down, not while held", () => {
    const reader = new PadReader();
    expect(reader.read(pad(["a"]), 0.016).pressed.has("a")).toBe(true);
    for (let i = 0; i < 30; i++) expect(reader.read(pad(["a"]), 0.016).pressed.has("a")).toBe(false);
    expect(reader.read(pad([]), 0.016).pressed.size).toBe(0);
    expect(reader.read(pad(["a"]), 0.016).pressed.has("a")).toBe(true);
  });

  it("treats triggers as analog but presses them past half travel", () => {
    const reader = new PadReader();
    const light = reader.read(pad([], [0, 0, 0, 0], [0.3, 0]), 0.016);
    expect(light.leftTrigger).toBeCloseTo(0.3);
    expect(light.pressed.has("lt")).toBe(false);
    expect(reader.read(pad([], [0, 0, 0, 0], [0.8, 0]), 0.016).pressed.has("lt")).toBe(true);
  });

  it("repeats a held stick direction only after a delay, then steadily", () => {
    const reader = new PadReader();
    const dt = 0.02;
    let fires = 0;
    let time = 0;
    const fireTimes: number[] = [];
    while (time < REPEAT_DELAY + REPEAT_INTERVAL * 3 + 0.001) {
      if (reader.read(pad([], [0, 0, 0.9, 0]), dt).aim) {
        fires++;
        fireTimes.push(time);
      }
      time += dt;
    }
    expect(fireTimes[0]).toBe(0);
    expect(fireTimes[1]).toBeGreaterThanOrEqual(REPEAT_DELAY - dt);
    // The push, the first repeat after the delay, then one per interval.
    expect(fires).toBe(5);
  });

  it("repeats a held button for hold-to-repeat actions, without repeating its press", () => {
    const reader = new PadReader();
    const dt = 1 / 60;
    let presses = 0;
    let repeats = 0;
    // The press, one repeat after the delay, then two more at the steady rate.
    const seconds = REPEAT_DELAY + 2.5 * BUTTON_REPEAT_INTERVAL;
    for (let t = 0; t < seconds; t += dt) {
      const frame = reader.read(pad(["y"]), dt);
      if (frame.pressed.has("y")) presses += 1;
      if (frame.repeated.has("y")) repeats += 1;
    }
    expect(presses).toBe(1);
    expect(repeats).toBe(4);
    expect(reader.read(pad([]), dt).repeated.size).toBe(0);
    expect(reader.read(pad(["y"]), dt).repeated.has("y")).toBe(true);
  });

  it("aims with the right stick and navigates menus with the left", () => {
    const reader = new PadReader();
    const frame = reader.read(pad([], [-0.9, 0, 0, 0.9]), 0.016);
    expect(frame.aim?.[1]).toBeGreaterThan(0);
    expect(frame.menu?.[0]).toBeLessThan(0);
  });

  it("leaves the D-pad to the shop and strength in game: it moves menu focus, never the aim", () => {
    const reader = new PadReader();
    const frame = reader.read(pad(["up"]), 0.016);
    expect(frame.aim).toBeNull();
    expect(frame.menu).toEqual([0, -1]);
    expect(frame.repeated.has("up")).toBe(true);
  });
});

describe("strength and shop", () => {
  it("cycles 25 → 50 → 100 → 25 with X", () => {
    expect(cycleStrength(0.25)).toBe(0.5);
    expect(cycleStrength(0.5)).toBe(1);
    expect(cycleStrength(1)).toBe(0.25);
  });

  it("steps strength with D-pad left and right, stopping at the ends", () => {
    expect(stepStrength(0.5, 1)).toBe(1);
    expect(stepStrength(1, 1)).toBe(1);
    expect(stepStrength(0.5, -1)).toBe(0.25);
    expect(stepStrength(0.25, -1)).toBe(0.25);
  });

  it("cycles the unit Y buys with D-pad up and down, wrapping", () => {
    expect(cycleUnit("infantry", 1)).toBe("tank");
    expect(cycleUnit("tank", 1)).toBe("ship");
    expect(cycleUnit("jet", 1)).toBe("infantry");
    expect(cycleUnit("infantry", -1)).toBe("jet");
  });
});

describe("direction-based target picking", () => {
  it("prefers what lies along the pushed direction over what is merely close", () => {
    const candidates = [
      { id: 1, at: [10, 0] as const },
      { id: 2, at: [0, -3] as const },
      { id: 3, at: [-6, 0.5] as const },
    ];
    expect(pickInDirection([0, 0], [1, 0], candidates)).toBe(1);
    expect(pickInDirection([0, 0], [-1, 0], candidates)).toBe(3);
    expect(pickInDirection([0, 0], [0, -1], candidates)).toBe(2);
    expect(pickInDirection([0, 0], [0, 1], candidates)).toBeNull();
  });

  it("from Wales: left picks Ireland, right/down picks England or France", () => {
    const { world, model, routing, indexOf } = loadRealWorld();
    const wales = indexOf("WLS");
    const state = createGame({ world, routing, player: wales, seed: 1 });
    const candidates = [...reachableTargets(state, wales)].map((id) => ({ id, at: model.shapes[id]!.label }));
    const origin = model.shapes[wales]!.label;
    expect(world.territories[pickInDirection(origin, [-1, 0], candidates)!]!.id).toBe("IRL");
    expect(["ENG", "FRA"]).toContain(world.territories[pickInDirection(origin, [1, 0], candidates)!]!.id);
    expect(["ENG", "FRA"]).toContain(world.territories[pickInDirection(origin, [0, 1], candidates)!]!.id);
  });

  it("LB/RB walk targets in order of distance, wrapping around", () => {
    const candidates = [
      { id: 7, at: [5, 0] as const },
      { id: 8, at: [1, 0] as const },
      { id: 9, at: [3, 0] as const },
    ];
    expect(cycleByDistance([0, 0], candidates, null, 1)).toBe(8);
    expect(cycleByDistance([0, 0], candidates, 8, 1)).toBe(9);
    expect(cycleByDistance([0, 0], candidates, 7, 1)).toBe(8);
    expect(cycleByDistance([0, 0], candidates, 8, -1)).toBe(7);
  });
});

describe("menu focus", () => {
  const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });

  it("moves down from a wide card to a left-aligned button beneath it", () => {
    // The title screen at 800×600: Continue spans the column, Play sits under its left end.
    const continueCard = box(72, 537, 420, 76);
    const play = box(71, 609, 163, 64);
    expect(pickBoxInDirection([continueCard, play], 0, [0, 1])).toBe(1);
    expect(pickBoxInDirection([continueCard, play], 1, [0, -1])).toBe(0);
  });

  it("steps through a grid row by row and stays put at the end of a row", () => {
    // Two columns of flag cards under a back button, as in the picker.
    const back = box(20, 47, 44, 44);
    const cards = [box(22, 245, 225, 190), box(260, 245, 225, 190), box(22, 448, 225, 190), box(260, 448, 225, 190)];
    const all = [back, ...cards];
    const card = (i: number): number => 1 + i;
    expect(pickBoxInDirection(all, card(0), [1, 0])).toBe(card(1));
    expect(pickBoxInDirection(all, card(0), [0, 1])).toBe(card(2));
    expect(pickBoxInDirection(all, card(3), [0, -1])).toBe(card(1));
    expect(pickBoxInDirection(all, card(2), [-1, 0])).toBeNull();
    expect(pickBoxInDirection(all, card(1), [1, 0])).toBeNull();
    expect(pickBoxInDirection(all, card(0), [0, -1])).toBe(0);
  });
});
