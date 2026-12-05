/**
 * How an empire spends its gold: the same four-button shop for everyone. AIs and
 * the test bot both shop with `shopSensibly`, which keeps a mix that fits the map
 * around them: tanks for land neighbours, warships for lands across the sea, jets
 * for far reach, and always some infantry to defend and garrison.
 */
import { UNIT_COST } from "./balance.ts";
import { buyBlock, buyUnits, targetsByMode, type GameState } from "./game.ts";
import { UNIT_KINDS, unitsValue, type AttackMode, type UnitKind, type Units } from "./units.ts";

/** Share of the army's value kept in infantry: the best defenders, and the only paratroopers. */
const INFANTRY_SHARE = 0.3;
/** Never more than this many shop decisions per call (each may buy many units). */
const MAX_STEPS = 40;

export type ReachCounts = Record<AttackMode, number>;

/** How many lands `empire` could attack by each mode, counting jet range even without jets. */
export function reachCounts(state: GameState, empire: number): ReachCounts {
  const counts: ReachCounts = { land: 0, sea: 0, air: 0 };
  for (const mode of targetsByMode(state, empire, true).values()) counts[mode] += 1;
  return counts;
}

/** The share of the army's value each unit type should have, for these surroundings. */
export function desiredMix(counts: ReachCounts): Record<UnitKind, number> {
  const weights = {
    tank: counts.land + 0.5 * counts.sea,
    ship: counts.sea > 0 ? 0.5 * counts.sea + 0.5 : 0,
    jet: 0.2 * (counts.land + counts.sea) + (counts.air > 0 ? 1 : 0),
  };
  const total = weights.tank + weights.ship + weights.jet;
  if (total === 0) return { infantry: 1, tank: 0, ship: 0, jet: 0 };
  const rest = 1 - INFANTRY_SHARE;
  return {
    infantry: INFANTRY_SHARE,
    tank: (rest * weights.tank) / total,
    ship: (rest * weights.ship) / total,
    jet: (rest * weights.jet) / total,
  };
}

/**
 * The unit type to buy next: a warship first when lands across the sea are the
 * way forward, a jet first when only jet range is left, otherwise whichever type
 * is furthest below its share of `desiredMix`.
 */
export function nextPurchase(army: Units, counts: ReachCounts): UnitKind {
  if (counts.sea > 0 && army.ship < 1) return "ship";
  if (counts.land === 0 && counts.sea === 0 && counts.air > 0 && army.jet < 1) return "jet";
  const mix = desiredMix(counts);
  const total = unitsValue(army);
  let best: UnitKind = "infantry";
  let bestDeficit = -Infinity;
  for (const kind of UNIT_KINDS) {
    if (mix[kind] <= 0) continue;
    const deficit = mix[kind] - (total > 0 ? (army[kind] * UNIT_COST[kind]) / total : 0);
    if (deficit > bestDeficit) {
      bestDeficit = deficit;
      best = kind;
    }
  }
  return best;
}

/**
 * Spend gold until the army is worth `targetValue` (or the cap). When the next
 * unit it wants is too dear it stops and saves up rather than settling for
 * cheaper ones, which is what makes tanks, warships and jets possible at all.
 * Returns how many units were bought.
 */
export function shopSensibly(state: GameState, empire: number, targetValue: number): number {
  const e = state.empires[empire];
  if (!e) return 0;
  const counts = reachCounts(state, empire);
  let bought = 0;
  for (let step = 0; step < MAX_STEPS; step++) {
    const value = unitsValue(e.army);
    const goal = Math.min(targetValue, e.armyCap);
    if (value >= goal) break;
    const kind = nextPurchase(e.army, counts);
    if (buyBlock(state, e, kind) !== null) break;
    // Buy towards the type's share of the goal in one go, at least one.
    const want = desiredMix(counts)[kind] * goal - e.army[kind] * UNIT_COST[kind];
    const count = Math.max(1, Math.ceil(Math.min(want, goal - value) / UNIT_COST[kind]));
    const got = buyUnits(state, empire, kind, count);
    if (got === 0) break;
    bought += got;
  }
  return bought;
}
