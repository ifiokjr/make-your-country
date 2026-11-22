import { NEUTRAL, defenseOf, isInGracePeriod, reachableTargets, sendArmy, troopsEnRoute, type Empire, type GameState } from "./game.ts";

/** Attack only with this much margin over the visible defence. */
const SAFETY_MARGIN = 1.25;
/** Never commit more than this share of the pool to one attack. */
const MAX_COMMIT = 0.85;

/**
 * One AI decision: pick the juiciest reachable territory it can confidently
 * beat and send just enough troops (plus margin). Sleepy AIs skip turns, so
 * the world fills with a handful of real rival empires instead of chaos.
 */
export function thinkAi(state: GameState, empire: Empire): void {
  const ai = empire.ai;
  if (!ai) return;
  const rng = state.rng;
  ai.cooldown = rng.range(4, 10) / (0.4 + ai.aggression);

  if (empire.troops < empire.troopCap * 0.4 || rng.next() > ai.aggression) return;

  const grace = isInGracePeriod(state);
  let best: { target: number; send: number; score: number } | null = null;
  for (const target of reachableTargets(state, empire.index)) {
    const ownerIndex = state.owner[target]!;
    const targetsPlayer = ownerIndex === state.player && state.player !== null;
    if (targetsPlayer && grace) continue;
    const needed = (defenseOf(state, target) - troopsEnRoute(state, empire.index, target)) * SAFETY_MARGIN + 4;
    if (needed > empire.troops * MAX_COMMIT) continue;
    const territory = state.world.territories[target]!;
    const owner = ownerIndex === NEUTRAL ? null : (state.empires[ownerIndex] ?? null);
    let score = (territory.weight + 1) / Math.max(needed, 1);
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
