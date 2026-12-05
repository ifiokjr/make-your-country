import { UNIT_HOLD } from "./balance.ts";
import { attackPower, hasGroundForces, noUnits, scaleUnits, type AttackMode, type Units } from "./units.ts";

/** Outcome of an army arriving at a territory. Pure so it can be unit-tested in isolation. */
export interface BattleResult {
  captured: boolean;
  /** Garrison left in the territory afterwards (the attacker's if captured). */
  garrison: number;
  /** Defence the defending empire loses from its banked pool. */
  defenderPoolLoss: number;
  /** Attacking strength left over after filling the new garrison; returned to the attacker. */
  attackerRefund: number;
}

/**
 * The defence is the local garrison plus reinforcements from the owner's pool.
 * Attackers win only if they strictly outnumber it. On a win the survivors
 * garrison the territory up to its cap (never below `minGarrison`, the locals
 * rallying to the new flag) and the rest go home; on a loss both
 * defending sources are worn down in proportion to their share of the defence.
 */
export function resolveBattle(attackers: number, garrison: number, reinforcements: number, garrisonCap: number, minGarrison = 1): BattleResult {
  const defence = garrison + reinforcements;
  if (attackers > defence) {
    const survivors = attackers - defence;
    const newGarrison = Math.min(garrisonCap, Math.max(minGarrison, survivors));
    return { captured: true, garrison: newGarrison, defenderPoolLoss: reinforcements, attackerRefund: Math.max(0, survivors - newGarrison) };
  }
  const garrisonShare = defence > 0 ? garrison / defence : 0;
  return {
    captured: false,
    garrison: Math.max(0, garrison - attackers * garrisonShare),
    defenderPoolLoss: attackers * (1 - garrisonShare),
    attackerRefund: 0,
  };
}

export type AttackOutcome = "captured" | "shattered" | "repelled";

export interface AttackResult {
  outcome: AttackOutcome;
  garrison: number;
  defenderPoolLoss: number;
  /** Surviving attackers who don't stay to garrison: they rejoin the attacker's army. */
  returning: Units;
}

/**
 * A mixed army arrives. Its strength is its attack power for this mode. If it
 * beats the defence, every unit type loses the same share (defence ÷ attack).
 * Then:
 *
 * - **captured** when the attack brought ground forces (infantry or tanks):
 *   surviving infantry, then tanks, garrison the land up to its cap (never below
 *   `minGarrison`, the locals rallying to the new flag); everyone else goes home.
 * - **shattered** when it was ships or jets alone: they can't hold ground, so
 *   the garrison is wiped out and the land stays with its owner until a ground
 *   attack walks in.
 *
 * A losing attack is destroyed and wears the defence down as `resolveBattle` does.
 */
export function resolveAttack(units: Units, mode: AttackMode, garrison: number, reinforcements: number, garrisonCap: number, minGarrison: number): AttackResult {
  const power = attackPower(units, mode);
  const defence = garrison + reinforcements;
  if (power <= defence) {
    const lost = resolveBattle(power, garrison, reinforcements, garrisonCap, minGarrison);
    return { outcome: "repelled", garrison: lost.garrison, defenderPoolLoss: lost.defenderPoolLoss, returning: noUnits() };
  }
  const survivors = scaleUnits(units, (power - defence) / power);
  if (!hasGroundForces(units)) return { outcome: "shattered", garrison: 0, defenderPoolLoss: reinforcements, returning: survivors };
  const infantryStaying = Math.min(survivors.infantry, garrisonCap);
  const tanksStaying = Math.min(survivors.tank, (garrisonCap - infantryStaying) / UNIT_HOLD.tank);
  const held = infantryStaying * UNIT_HOLD.infantry + tanksStaying * UNIT_HOLD.tank;
  return {
    outcome: "captured",
    garrison: Math.min(garrisonCap, Math.max(minGarrison, held)),
    defenderPoolLoss: reinforcements,
    returning: { ...survivors, infantry: survivors.infantry - infantryStaying, tank: survivors.tank - tanksStaying },
  };
}
