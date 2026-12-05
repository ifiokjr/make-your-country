/**
 * The four unit types and the pure rules for what joins an attack. Numbers live in
 * `balance.ts`; this module turns them into decisions:
 *
 * | reached by | infantry          | tanks             | warships   | jets      |
 * | ---------- | ----------------- | ----------------- | ---------- | --------- |
 * | land       | yes               | yes (strongest)   | no         | yes       |
 * | sea        | yes, aboard ships | yes, aboard ships | required   | yes       |
 * | air        | as paratroopers   | no                | no         | required  |
 *
 * Only infantry and tanks can take a country. Ships and jets fight, but an attack
 * that wins without ground troops only shatters the garrison (see `combat.ts`).
 */
import { PARATROOPERS_PER_JET, UNIT_ATTACK, UNIT_COST, UNIT_DEFENCE } from "./balance.ts";

export const UNIT_KINDS = ["infantry", "tank", "ship", "jet"] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];

/** A count per unit type. Counts may be fractional inside the simulation; the UI floors them. */
export type Units = Record<UnitKind, number>;

/** How an attack reaches its target: over a land border, across the sea, or by air. */
export type AttackMode = "land" | "sea" | "air";

export const UNIT_NAMES: Record<UnitKind, { one: string; many: string; short: string }> = {
  infantry: { one: "infantry", many: "infantry", short: "inf" },
  tank: { one: "tank", many: "tanks", short: "tank" },
  ship: { one: "warship", many: "warships", short: "ship" },
  jet: { one: "jet", many: "jets", short: "jet" },
};

/** The unit an attack by this mode can't launch without. */
export const REQUIRED_UNIT: Record<AttackMode, UnitKind | null> = { land: null, sea: "ship", air: "jet" };

export function noUnits(): Units {
  return { infantry: 0, tank: 0, ship: 0, jet: 0 };
}

export function addUnits(into: Units, more: Units): void {
  for (const kind of UNIT_KINDS) into[kind] += more[kind];
}

export function subtractUnits(from: Units, less: Units): void {
  for (const kind of UNIT_KINDS) from[kind] = Math.max(0, from[kind] - less[kind]);
}

export function scaleUnits(units: Units, factor: number): Units {
  return { infantry: units.infantry * factor, tank: units.tank * factor, ship: units.ship * factor, jet: units.jet * factor };
}

export function totalUnits(units: Units): number {
  return units.infantry + units.tank + units.ship + units.jet;
}

/** What the units cost, in gold. */
export function unitsValue(units: Units): number {
  let gold = 0;
  for (const kind of UNIT_KINDS) gold += units[kind] * UNIT_COST[kind];
  return gold;
}

export function canJoin(kind: UnitKind, mode: AttackMode): boolean {
  return UNIT_ATTACK[kind][mode] > 0;
}

export function attackPower(units: Units, mode: AttackMode): number {
  let power = 0;
  for (const kind of UNIT_KINDS) power += units[kind] * UNIT_ATTACK[kind][mode];
  return power;
}

/** Defence banked units lend a territory; warships guard only coastal ones. */
export function defencePower(units: Units, coastal: boolean): number {
  let power = 0;
  for (const kind of UNIT_KINDS) if (kind !== "ship" || coastal) power += units[kind] * UNIT_DEFENCE[kind];
  return power;
}

/** Infantry and tanks: the only units that can take and hold a country. */
export function hasGroundForces(units: Units): boolean {
  return units.infantry >= 1 || units.tank >= 1;
}

export type OrderProblem = "missing-ship" | "missing-jet" | "empty";

/**
 * The units a strength button sends: `fraction` of every type that can join this
 * mode, whole units only. Air strikes carry at most `PARATROOPERS_PER_JET`
 * infantry per jet. Returns the problem instead when the order can't go.
 */
export function orderFor(army: Units, mode: AttackMode, fraction: number): Units | OrderProblem {
  const share = Math.min(1, Math.max(0, fraction));
  const order = noUnits();
  for (const kind of UNIT_KINDS) if (canJoin(kind, mode)) order[kind] = Math.floor(army[kind] * share);
  // Always send at least one carrier when you have it: 25% of a single ship is still a ship.
  const required = REQUIRED_UNIT[mode];
  if (required !== null && share > 0 && order[required] < 1 && army[required] >= 1) order[required] = 1;
  if (mode === "air") order.infantry = Math.min(order.infantry, order.jet * PARATROOPERS_PER_JET);
  if (required === "ship" && order.ship < 1) return "missing-ship";
  if (required === "jet" && order.jet < 1) return "missing-jet";
  return totalUnits(order) < 1 ? "empty" : order;
}

/** The unit that gives an attack its look and sound: jets, then warships, then tanks, then infantry. */
export function leadUnit(units: Units): UnitKind {
  if (units.jet >= 1) return "jet";
  if (units.ship >= 1) return "ship";
  if (units.tank >= 1) return "tank";
  return "infantry";
}

/** "120 inf · 3 tanks · 1 jet". */
export function describeUnits(units: Units): string {
  const parts: string[] = [];
  for (const kind of UNIT_KINDS) {
    const count = Math.floor(units[kind]);
    if (count < 1) continue;
    const names = UNIT_NAMES[kind];
    parts.push(`${formatCount(count)} ${kind === "infantry" ? names.short : count === 1 ? names.short : `${names.short}s`}`);
  }
  return parts.join(" · ");
}

export function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 10_000) return `${(value / 1000).toFixed(0)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(Math.floor(value));
}
