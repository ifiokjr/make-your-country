import { STRENGTHS } from "../../src/game/balance.ts";
import { thinkAi } from "../../src/game/ai.ts";
import { formEmpire, formableEmpires } from "../../src/game/empires.ts";
import { defenseOf, planAttack, powerEnRoute, sendArmy, targetsByMode, tick, type GameState, type GameStatus } from "../../src/game/game.ts";
import { shopSensibly } from "../../src/game/shop.ts";
import { hasGroundForces, unitsValue } from "../../src/game/units.ts";

/** A bot needs this margin over the defence it can see before it commits. */
const CONFIDENCE = 1.1;

/** With its army this full, the bot attacks up to `RICH_ATTACKS` times per decision. */
const RICH_AT_CAP = 0.9;
const RICH_ATTACKS = 3;

/** With its army this full and nothing beatable, the bot throws everything at the weakest land anyway. */
const SIEGE_AT_CAP = 0.95;

/**
 * A "reasonable player": every decision it spends all its gold in the shop (the
 * same sensible mix the AIs buy), then attacks what the target card makes look
 * best: the most cities per unit of defence among lands it can take with the
 * 25/50/100% buttons a human has. Like a person, it does not sit on a full army:
 * with nothing it can take it throws everything at the weakest land instead, and
 * a jet strike that only shatters the garrison still opens the way.
 */
export function playReasonably(state: GameState, player: number): void {
  const empire = state.empires[player];
  if (!empire?.alive) return;
  for (const historic of formableEmpires(state, player)) formEmpire(state, player, historic.id);
  shopSensibly(state, player, Infinity);
  // With a full army gold is going to waste, so a person clicks faster: a few attacks per decision.
  const attacks = unitsValue(empire.army) >= empire.armyCap * RICH_AT_CAP ? RICH_ATTACKS : 1;
  for (let i = 0; i < attacks; i++) if (!attackOnce(state, player)) break;
}

/** Launch the best attack available. Returns whether one went. */
function attackOnce(state: GameState, player: number): boolean {
  const empire = state.empires[player]!;
  let weakest: { target: number; needed: number } | null = null;
  let best: { target: number; strength: number; value: number } | null = null;
  for (const target of targetsByMode(state, player).keys()) {
    const needed = (defenseOf(state, target) - powerEnRoute(state, player, target)) * CONFIDENCE + 1;
    if (needed <= 0) continue;
    if (!weakest || needed < weakest.needed) weakest = { target, needed };
    const strength = STRENGTHS.find((s) => {
      const plan = planAttack(state, player, target, s);
      return !("problem" in plan) && hasGroundForces(plan.order) && plan.power >= needed;
    });
    if (strength === undefined) continue;
    const value = (state.world.territories[target]!.cities.length + 1) / needed;
    if (!best || value > best.value) best = { target, strength, value };
  }
  if (best) return sendArmy(state, player, best.target, best.strength) !== null;
  if (weakest && unitsValue(empire.army) >= empire.armyCap * SIEGE_AT_CAP) return sendArmy(state, player, weakest.target, 1) !== null;
  return false;
}

export interface GameOutcome {
  status: GameStatus;
  seconds: number;
  lands: number;
  peakShare: number;
}

/** Seconds between the bot's decisions: roughly a human tapping a target and Attack. */
const DECISION_SECONDS = 2;

/** Play one whole game, bot versus the normal AI, until it ends or `maxSeconds` pass. */
export function playOut(state: GameState, maxSeconds: number, dt = 0.1): GameOutcome {
  const player = state.player;
  if (player === null) throw new Error("playOut needs a player");
  let nextDecision = 0;
  while (state.status.kind === "playing" && state.time < maxSeconds) {
    if (state.time >= nextDecision) {
      nextDecision += DECISION_SECONDS;
      playReasonably(state, player);
    }
    tick(state, dt, thinkAi);
    state.events.length = 0;
  }
  const empire = state.empires[player]!;
  return { status: state.status, seconds: state.time, lands: empire.territories.length, peakShare: empire.stats.peakShare };
}
