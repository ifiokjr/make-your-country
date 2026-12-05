/**
 * Every gameplay tuning number lives here so balance changes are one-file edits.
 * Times are in seconds, prices in gold, and attack, defence and garrisons in
 * infantry-equivalents (one infantry = 1).
 */

/**
 * You win by ruling every playable country, and lose only when your last land falls.
 * Once any empire holds this share of the world's land (or of its countries), everyone else's will to fight
 * erodes (see `MORALE_*`), so the endgame mops up instead of dragging on.
 */
export const MORALE_LEADER_SHARE = 0.6;
/** Demoralised garrisons sink towards this share of their cap… */
export const MORALE_GARRISON_FLOOR = 0.2;
/** …losing this share of their cap per second, and they stop refilling. */
export const MORALE_DECAY_PER_SECOND = 0.02;

/** Each historical empire formed adds this much to income (two formed: +50%). */
export const FORMED_INCOME_BONUS = 0.25;

/**
 * Gold is the whole economy: every city earns this much a second, so an empire
 * with 12 cities earns exactly 12×. Nothing else earns; every unit is bought.
 */
export const GOLD_PER_CITY = 1000;

/**
 * The four units. Prices are the owner's and fixed. Attack power is counted in
 * infantry-equivalents, per way of reaching the target (0 = can't take part):
 *
 * - Infantry is cheap and goes anywhere (by ship across the sea, by parachute
 *   under jets). It is the best defender per gold and holds conquered ground.
 * - Tanks are the land hammer: 400 infantry's punch for 200 infantry's price.
 *   They cross the sea only aboard warships, weaker when storming a beach.
 * - Warships carry and lead sea attacks, and guard their owner's coasts.
 * - Jets strike anywhere within air range, hard, but can't hold ground and
 *   defend poorly.
 */
export const UNIT_COST = { infantry: 10, tank: 2000, ship: 4000, jet: 4000 } as const;
export const UNIT_ATTACK = {
  infantry: { land: 1, sea: 1, air: 1 },
  tank: { land: 400, sea: 250, air: 0 },
  ship: { land: 0, sea: 800, air: 0 },
  jet: { land: 500, sea: 500, air: 500 },
} as const;
/** Defence each banked unit lends when its owner's lands are attacked (ships only on the coast). */
export const UNIT_DEFENCE = { infantry: 1, tank: 150, ship: 600, jet: 100 } as const;
/** Garrison each surviving unit provides when it takes a country: only ground forces hold land. */
export const UNIT_HOLD = { infantry: 1, tank: 120, ship: 0, jet: 0 } as const;
/** Each jet in an air strike can drop this many infantry as paratroopers. */
export const PARATROOPERS_PER_JET = 50;
/** One tap of the Infantry button buys this many (at 10 gold each). */
export const INFANTRY_BATCH = 100;

/** Gold the player starts with: one warship or jet, so even an island micro-state can strike at once. */
export const PLAYER_START_GOLD = 4000;
/**
 * The main pacing dial: how many infantry make one "squad", the unit garrisons,
 * starting armies and army caps are sized in. Raising it makes every country
 * harder to take relative to income. `tests/pacing.test.ts` keeps world conquest
 * at roughly 15–25 minutes.
 */
const SQUAD = 850;
/** Gold to raise one squad of infantry. */
const SQUAD_GOLD = SQUAD * UNIT_COST.infantry;

/** Infantry the player starts with: a head start that keeps one-city micro-states playable. */
export const PLAYER_START_INFANTRY = 70 * SQUAD;
/** AIs start with up to this many. */
export const AI_START_INFANTRY = 20 * SQUAD;

const GARRISON_BASE = 8 * SQUAD;
const GARRISON_PER_WEIGHT = 7 * SQUAD;
/**
 * Extra garrison per million km². Land share decides the game, so giants must
 * cost what they are worth: without this, Russia changes hands every few seconds.
 */
const GARRISON_PER_MKM2 = 10 * SQUAD;
/** Seconds for an empty garrison to refill completely. */
export const GARRISON_REFILL_SECONDS = 45;
/** A freshly conquered territory is garrisoned with at least this share of its cap. */
export const CAPTURE_GARRISON_SHARE = 0.7;

/** Every army may be worth at least this much gold… */
const ARMY_CAP_BASE_GOLD = 60 * SQUAD_GOLD;
/** …plus this many seconds of income. Past the cap the shop says "full". */
const ARMY_CAP_INCOME_SECONDS = 40;
/**
 * The player's army never caps below this, so a micro-state boxed in by one
 * strong neighbour (Vatican City and Italy) can save up for a decisive strike.
 */
const PLAYER_MIN_ARMY_CAP_GOLD = 260 * SQUAD_GOLD;

/** Share of the owner's banked defence that rushes to defend a territory (scaled by its weight share). */
export const POOL_DEFENSE_SHARE = 0.4;

/** Seconds an army needs regardless of distance, and its speed in projected world units per second. */
export const ARMY_BASE_SECONDS = 0.7;
export const ARMY_SPEED = 55;
/** Jets (and their paratroopers) fly this many times faster. */
export const AIR_SPEED_FACTOR = 2;

/** AIs leave the player alone for this long at the start. */
export const AI_GRACE_SECONDS = 120;

export const STRENGTHS = [0.25, 0.5, 1] as const;
export type Strength = (typeof STRENGTHS)[number];

/**
 * Compressed size score: a sub-linear blend of area and population so that
 * giants are strong but not untouchable, and micro-states are weak but alive.
 */
export function weightOf(areaKm2: number, population: number): number {
  return (areaKm2 / 1e4) ** 0.35 + (population / 1e6) ** 0.35;
}

/** Gold per second for an empire holding `cities` cities. */
export function incomeOf(cities: number): number {
  return GOLD_PER_CITY * cities;
}

export function garrisonCapOf(weight: number, areaKm2: number): number {
  return GARRISON_BASE + GARRISON_PER_WEIGHT * weight + GARRISON_PER_MKM2 * (areaKm2 / 1e6);
}

/** Most an army may be worth, in gold; the shop stops there. */
export function armyCapOf(income: number, isPlayer: boolean): number {
  const cap = ARMY_CAP_BASE_GOLD + ARMY_CAP_INCOME_SECONDS * income;
  return isPlayer ? Math.max(PLAYER_MIN_ARMY_CAP_GOLD, cap) : cap;
}

export function armySeconds(distance: number, speedFactor = 1): number {
  return ARMY_BASE_SECONDS + distance / (ARMY_SPEED * speedFactor);
}
