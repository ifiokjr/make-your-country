/** Outcome of an army arriving at a territory. Pure so it can be unit-tested in isolation. */
export interface BattleResult {
  captured: boolean;
  /** Garrison left in the territory afterwards (the attacker's if captured). */
  garrison: number;
  /** Troops the defending empire loses from its banked pool. */
  defenderPoolLoss: number;
  /** Attacking troops left over after filling the new garrison; returned to the attacker's pool. */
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
