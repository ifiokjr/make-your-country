import { formEmpire, formableEmpires } from "./empires.ts";
import { NEUTRAL, defenseOf, isInGracePeriod, planAttack, powerEnRoute, sendArmy, targetsByMode, type Empire, type GameState } from "./game.ts";
import { shopSensibly } from "./shop.ts";
import { hasGroundForces, unitsValue } from "./units.ts";

/** Attack only with this much margin over the visible defence… */
const SAFETY_MARGIN = 1.25;
/** …plus this much, so tiny garrisons aren't attacked with a handful of men. */
const SAFETY_EXTRA = 500;
/** Never commit more than this share of the army to one attack. */
const MAX_COMMIT = 0.85;
/**
 * How much a million km² adds to a target's appeal once an AI's army is full.
 * Hungry AIs grab whatever is cheap; rich ones go for the land that wins games.
 */
const RICH_AREA_APPEAL_PER_MKM2 = 1;
/** Army value share (of its cap) at which an AI counts as rich. */
const RICH_AT_CAP = 0.9;
/**
 * Standing army an AI buys up to, as a share of its cap: sleepy empires keep
 * this much, the most aggressive a full army. The rest of their gold waits.
 */
const STANDING_ARMY_SHARE = 0.35;
/** After this many seconds every AI grows bolder each minute, so a deadlocked world always resolves. */
const LATE_GAME_SECONDS = 14 * 60;
const LATE_GAME_BOLDNESS_PER_MINUTE = 0.08;

/**
 * One AI decision: shop for a sensible mix, then pick the juiciest land it can
 * confidently take and send just enough (plus margin) of every unit that can go.
 * Sleepy AIs skip turns, so the world fills with a handful of real rival empires
 * instead of chaos.
 */
export function thinkAi(state: GameState, empire: Empire): void {
  const ai = empire.ai;
  if (!ai) return;
  const rng = state.rng;
  const aggression = Math.min(1, ai.aggression + lateGameBoldness(state.time));
  ai.cooldown = rng.range(4, 10) / (0.4 + aggression);
  // Proclaim any historical empire within reach of its crown: the bonus is free.
  for (const historic of formableEmpires(state, empire.index)) formEmpire(state, empire.index, historic.id);
  shopSensibly(state, empire.index, empire.armyCap * (STANDING_ARMY_SHARE + (1 - STANDING_ARMY_SHARE) * aggression));

  const armyValue = unitsValue(empire.army);
  if (armyValue < empire.armyCap * 0.4 || rng.next() > aggression) return;

  const grace = isInGracePeriod(state);
  // Only in long games: early on, rich AIs grabbing giants would outrun any player.
  const rich = state.time >= LATE_GAME_SECONDS && armyValue >= empire.armyCap * RICH_AT_CAP;
  let best: { target: number; fraction: number; score: number } | null = null;
  for (const target of targetsByMode(state, empire.index).keys()) {
    const ownerIndex = state.owner[target]!;
    const targetsPlayer = ownerIndex === state.player && state.player !== null;
    if (targetsPlayer && grace) continue;
    const owner = ownerIndex === NEUTRAL ? null : (state.empires[ownerIndex] ?? null);
    const full = planAttack(state, empire.index, target, 1);
    if ("problem" in full || !hasGroundForces(full.order)) continue;
    const needed = (defenseOf(state, target) - powerEnRoute(state, empire.index, target)) * SAFETY_MARGIN + SAFETY_EXTRA;
    if (needed > full.power * MAX_COMMIT) continue;
    const territory = state.world.territories[target]!;
    const appeal = territory.weight + 1 + (rich ? RICH_AREA_APPEAL_PER_MKM2 * (territory.areaKm2 / 1e6) : 0);
    let score = appeal / Math.max(needed, 1);
    if (owner === null) score *= 1.2;
    else if (owner.territories.length === 1) score *= 1.15;
    // A little mercy: the player is a target, but not everyone's favourite one.
    if (targetsPlayer) score *= 0.75;
    score *= rng.range(0.7, 1.3);
    if (!best || score > best.score) best = { target, fraction: needed / full.power, score };
  }
  if (!best) return;
  sendArmy(state, empire.index, best.target, Math.min(MAX_COMMIT, best.fraction));
}

/** Extra aggression once the game runs long. */
export function lateGameBoldness(seconds: number): number {
  return Math.max(0, (seconds - LATE_GAME_SECONDS) / 60) * LATE_GAME_BOLDNESS_PER_MINUTE;
}
