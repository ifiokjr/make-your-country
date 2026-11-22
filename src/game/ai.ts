import { formEmpire, formableEmpires } from "./empires.ts";
import { NEUTRAL, defenseOf, isInGracePeriod, reachableTargets, recruit, sendArmy, troopsEnRoute, type Empire, type GameState } from "./game.ts";

/** Attack only with this much margin over the visible defence. */
const SAFETY_MARGIN = 1.25;
/** Never commit more than this share of the pool to one attack. */
const MAX_COMMIT = 0.85;
/**
 * How much a million km² adds to a target's appeal once an AI's treasury is full.
 * Hungry AIs grab whatever is cheap; rich ones go for the land that wins games.
 */
const RICH_AREA_APPEAL_PER_MKM2 = 1;
/** Treasury share at which an AI counts as rich. */
const RICH_AT_CAP = 0.9;
/**
 * Standing army an AI recruits up to, as a share of its cap: sleepy empires keep
 * this much, the most aggressive a full army. The rest of their money waits.
 */
const STANDING_ARMY_SHARE = 0.35;
/** After this many seconds every AI grows bolder each minute, so a deadlocked world always resolves. */
const LATE_GAME_SECONDS = 14 * 60;
const LATE_GAME_BOLDNESS_PER_MINUTE = 0.08;

/**
 * One AI decision: spend the treasury on troops, then pick the juiciest reachable
 * territory it can confidently beat and send just enough troops (plus margin).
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
  const standingArmy = empire.troopCap * (STANDING_ARMY_SHARE + (1 - STANDING_ARMY_SHARE) * aggression);
  while (empire.troops < standingArmy && recruit(state, empire.index));

  if (empire.troops < empire.troopCap * 0.4 || rng.next() > aggression) return;

  const grace = isInGracePeriod(state);
  // Only in long games: early on, rich AIs grabbing giants would outrun any player.
  const rich = state.time >= LATE_GAME_SECONDS && empire.troops >= empire.troopCap * RICH_AT_CAP;
  let best: { target: number; send: number; score: number } | null = null;
  for (const target of reachableTargets(state, empire.index)) {
    const ownerIndex = state.owner[target]!;
    const targetsPlayer = ownerIndex === state.player && state.player !== null;
    if (targetsPlayer && grace) continue;
    const needed = (defenseOf(state, target) - troopsEnRoute(state, empire.index, target)) * SAFETY_MARGIN + 4;
    if (needed > empire.troops * MAX_COMMIT) continue;
    const territory = state.world.territories[target]!;
    const owner = ownerIndex === NEUTRAL ? null : (state.empires[ownerIndex] ?? null);
    const appeal = territory.weight + 1 + (rich ? RICH_AREA_APPEAL_PER_MKM2 * (territory.areaKm2 / 1e6) : 0);
    let score = appeal / Math.max(needed, 1);
    if (owner === null) score *= 1.2;
    else if (owner.territories.length === 1) score *= 1.15;
    // A little mercy: the player is a target, but not everyone's favourite one.
    if (targetsPlayer) score *= 0.75;
    score *= rng.range(0.7, 1.3);
    if (!best || score > best.score) best = { target, send: needed, score };
  }
  if (!best) return;
  sendArmy(state, empire.index, best.target, Math.min(MAX_COMMIT, best.send / empire.troops));
}

/** Extra aggression once the game runs long. */
export function lateGameBoldness(seconds: number): number {
  return Math.max(0, (seconds - LATE_GAME_SECONDS) / 60) * LATE_GAME_BOLDNESS_PER_MINUTE;
}
