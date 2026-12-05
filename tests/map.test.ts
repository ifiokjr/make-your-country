import { describe, expect, it } from "vitest";
import { createGame } from "../src/game/game.ts";
import { shapeContains } from "../src/map/model.ts";
import { loadRealWorld } from "./support/real-world.ts";

const { world, model, routing, indexOf } = loadRealWorld();

describe("map model", () => {
  it("builds a non-empty shape for every territory", () => {
    expect(model.shapes).toHaveLength(world.territories.length);
    for (const [index, shape] of model.shapes.entries()) {
      expect(shape.polygons.length, world.territories[index]!.id).toBeGreaterThan(0);
      expect(shape.area, world.territories[index]!.id).toBeGreaterThan(0);
    }
  });

  it("places a territory's projected label inside its own land", () => {
    for (const id of ["FRA", "BRA", "ENG", "WLS"]) {
      const [lon, lat] = world.territories[indexOf(id)]!.label;
      const point = model.projection([lon, lat]);
      if (!point) throw new Error(`cannot project ${id}`);
      expect(shapeContains(model.shapes[indexOf(id)]!, point[0], point[1]), id).toBe(true);
    }
  });

  it("routes a Faroese army across the sea to Scotland", () => {
    const faroe = indexOf("FRO");
    const state = createGame({ world, routing, player: faroe, seed: 1 });
    const route = routing.route(state, faroe, indexOf("SCT"), "sea");
    expect(route).not.toBeNull();
    expect(route!.source).toBe(faroe);
    expect(route!.seconds).toBeGreaterThan(0);
  });

  it("refuses routes from empires that hold no neighbouring land", () => {
    const wales = indexOf("WLS");
    const state = createGame({ world, routing, player: wales, seed: 1 });
    expect(routing.route(state, wales, indexOf("JPN"), "sea")).toBeNull();
    expect(routing.route(state, wales, indexOf("JPN"), "air")).toBeNull();
  });
});
