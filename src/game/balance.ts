/**
 * Every gameplay tuning number lives here so balance changes are one-file edits.
 * Times are in seconds, troop amounts in whole-ish troops.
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
 * Money is the whole economy: every city earns this many coins a second, so an
 * empire with 12 cities earns exactly 12×. Nothing else earns; troops are bought.
 */
export const MONEY_PER_CITY = 1;
/** One Recruit buys this many troops… */
export const RECRUIT_TROOPS = 10;
/**
 * …for this many coins. The main pacing dial: at 35 a reasonable player conquers the
 * world in about 12–25 minutes (`tests/pacing.test.ts`); cheaper troops snowball faster.
 */
export const RECRUIT_COST = 35;
/** Coins the player starts with, three recruits' worth: a head start that keeps one-city micro-states playable. */
export const PLAYER_START_MONEY = 3 * RECRUIT_COST;

const GARRISON_BASE = 8;
const GARRISON_PER_WEIGHT = 7;
/**
 * Extra garrison per million km². Land share decides the game, so giants must
 * cost what they are worth: without this, Russia changes hands every few seconds.
 */
const GARRISON_PER_MKM2 = 10;
/** Seconds for an empty garrison to refill completely. */
export const GARRISON_REFILL_SECONDS = 45;
/** A freshly conquered territory is garrisoned with at least this share of its cap. */
export const CAPTURE_GARRISON_SHARE = 0.7;

const POOL_CAP_BASE = 60;
/** Seconds of full recruiting an empire's army can hold before Recruit is "full". */
const POOL_CAP_INCOME_SECONDS = 40;
/**
 * The player's army never caps below this, so a micro-state boxed in by one
 * strong neighbour (Vatican City and Italy) can save up for a decisive strike.
 */
const PLAYER_MIN_POOL_CAP = 260;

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

/** Coins per second for an empire holding `cities` cities. */
export function incomeOf(cities: number): number {
  return MONEY_PER_CITY * cities;
}

/** Troops per second that income buys when every coin goes on recruits. */
export function recruitRateOf(income: number): number {
  return (income * RECRUIT_TROOPS) / RECRUIT_COST;
}

export function garrisonCapOf(weight: number, areaKm2: number): number {
  return GARRISON_BASE + GARRISON_PER_WEIGHT * weight + GARRISON_PER_MKM2 * (areaKm2 / 1e6);
}

/**
 * Most coins a treasury holds: enough to raise one full army. Past that, income
 * is wasted, as troop regeneration once was, so a rich AI sitting on a full army
 * can't bank a fortune and re-arm instantly after every attack.
 */
export function moneyCapOf(troopCap: number): number {
  return (troopCap / RECRUIT_TROOPS) * RECRUIT_COST;
}

/** Most troops an empire can field at once; Recruit stops there. */
export function poolCapOf(income: number, isPlayer: boolean): number {
  const cap = POOL_CAP_BASE + POOL_CAP_INCOME_SECONDS * recruitRateOf(income);
  return isPlayer ? Math.max(PLAYER_MIN_POOL_CAP, cap) : cap;
}

export function armySeconds(distance: number): number {
  return ARMY_BASE_SECONDS + distance / ARMY_SPEED;
}
