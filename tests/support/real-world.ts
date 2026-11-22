import { readFileSync } from "node:fs";
import { join } from "node:path";
import data from "../../src/data/territories.json" with { type: "json" };
import type { Routing } from "../../src/game/game.ts";
import { createWorld, type TerritoriesFile, type World } from "../../src/game/world.ts";
import { createMapModel, createRouting, isTopology, type MapModel } from "../../src/map/model.ts";

/** The shipped world, map model and army routing, loaded once per test file. */
export interface RealWorld {
  world: World;
  model: MapModel;
  routing: Routing;
  indexOf(id: string): number;
}

export function loadRealWorld(): RealWorld {
  const file: TerritoriesFile = data;
  const world = createWorld(file.territories);
  const raw: unknown = JSON.parse(readFileSync(join(import.meta.dirname, "../../src/data/world.topo.json"), "utf8"));
  if (!isTopology(raw)) throw new Error("world.topo.json is not a territories topology");
  const model = createMapModel(raw, world);
  return {
    world,
    model,
    routing: createRouting(model),
    indexOf(id: string): number {
      const index = world.byId.get(id);
      if (index === undefined) throw new Error(`missing territory ${id}`);
      return index;
    },
  };
}
