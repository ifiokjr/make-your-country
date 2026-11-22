import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import data from "../src/data/territories.json" with { type: "json" };
import { createGame } from "../src/game/game.ts";
import { createWorld, type TerritoriesFile } from "../src/game/world.ts";
import { createMapModel, createRouting, isTopology, shapeContains } from "../src/map/model.ts";

const file: TerritoriesFile = data;
const world = createWorld(file.territories);
const raw: unknown = JSON.parse(readFileSync(join(import.meta.dirname, "../src/data/world.topo.json"), "utf8"));
if (!isTopology(raw)) throw new Error("world.topo.json is not a territories topology");
const model = createMapModel(raw, world);
const routing = createRouting(model);

function indexOf(id: string): number {
  const index = world.byId.get(id);
  if (index === undefined) throw new Error(`missing ${id}`);
  return index;
}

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
    const route = routing.route(state, faroe, indexOf("SCT"));
    expect(route).not.toBeNull();
    expect(route!.source).toBe(faroe);
    expect(route!.seconds).toBeGreaterThan(0);
  });

  it("refuses routes from empires that hold no neighbouring land", () => {
    const wales = indexOf("WLS");
    const state = createGame({ world, routing, player: wales, seed: 1 });
    expect(routing.route(state, wales, indexOf("JPN"))).toBeNull();
  });
});
