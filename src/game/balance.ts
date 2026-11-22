/**
 * Every gameplay tuning number lives here so balance changes are one-file edits.
 * Times are in seconds, troop amounts in whole-ish troops.
 */

/** Share of the world's land you must rule to win. An AI reaching it first ends your run. */
export const WIN_LAND_SHARE = 0.4;

/** Flat troops/second every empire gets regardless of land. */
const BASE_INCOME = 0.35;
const INCOME_PER_WEIGHT = 0.3;
/** The player's capital bonus: keeps micro-states like Vatican City playable. */
export const PLAYER_INCOME_BONUS = 1.1;

const GARRISON_BASE = 8;
const GARRISON_PER_WEIGHT = 7;
/** Seconds for an empty garrison to refill completely. */
export const GARRISON_REFILL_SECONDS = 45;
/** A freshly conquered territory is garrisoned with at least this share of its cap. */
export const CAPTURE_GARRISON_SHARE = 0.4;

const POOL_CAP_BASE = 60;
/** Seconds of income an empire can bank before regeneration stops. */
const POOL_CAP_INCOME_SECONDS = 40;

/** Share of the owner's banked troops that rushes to defend a territory (scaled by its weight share). */
export const POOL_DEFENSE_SHARE = 0.4;

/** Seconds an army needs regardless of distance, and its speed in projected world units per second. */
export const ARMY_BASE_SECONDS = 0.7;
export const ARMY_SPEED = 55;

/** AIs leave the player alone for this long at the start. */
export const AI_GRACE_SECONDS = 50;

export const STRENGTHS = [0.25, 0.5, 1] as const;
export type Strength = (typeof STRENGTHS)[number];

/**
 * Compressed size score: a sub-linear blend of area and population so that
 * giants are strong but not untouchable, and micro-states are weak but alive.
 */
export function weightOf(areaKm2: number, population: number): number {
  return (areaKm2 / 1e4) ** 0.35 + (population / 1e6) ** 0.35;
}

export function incomeOf(weight: number): number {
  return BASE_INCOME + INCOME_PER_WEIGHT * weight;
}

export function garrisonCapOf(weight: number): number {
  return GARRISON_BASE + GARRISON_PER_WEIGHT * weight;
}

export function poolCapOf(income: number): number {
  return POOL_CAP_BASE + POOL_CAP_INCOME_SECONDS * income;
}

export function armySeconds(distance: number): number {
  return ARMY_BASE_SECONDS + distance / ARMY_SPEED;
}
