import {
  AI_GRACE_SECONDS,
  AI_START_INFANTRY,
  CAPTURE_GARRISON_SHARE,
  FORMED_INCOME_BONUS,
  GARRISON_REFILL_SECONDS,
  INFANTRY_BATCH,
  MORALE_DECAY_PER_SECOND,
  MORALE_GARRISON_FLOOR,
  MORALE_LEADER_SHARE,
  PLAYER_START_GOLD,
  PLAYER_START_INFANTRY,
  POOL_DEFENSE_SHARE,
  UNIT_COST,
  armyCapOf,
  incomeOf,
} from "./balance.ts";
import { resolveAttack } from "./combat.ts";
import { createRng, type Rng } from "./rng.ts";
import {
  UNIT_KINDS,
  addUnits,
  attackPower,
  defencePower,
  noUnits,
  orderFor,
  scaleUnits,
  subtractUnits,
  totalUnits,
  unitsValue,
  type AttackMode,
  type OrderProblem,
  type UnitKind,
  type Units,
} from "./units.ts";
import type { World } from "./world.ts";

/** Owner value for land no empire holds (Taiwan, Kosovo, Western Sahara…). */
export const NEUTRAL = -1;

export type Point = readonly [number, number];

/** Where an army leaves from and lands, and how long the trip takes. */
export interface Route {
  source: number;
  from: Point;
  to: Point;
  seconds: number;
}

/** Geometry-aware path finding is injected so game rules stay free of map rendering. */
export interface Routing {
  /** The best launch point for an attack on `target` by `mode` (see `launchSources`). */
  route(state: GameState, empire: number, target: number, mode: AttackMode): Route | null;
}

export interface AiPersonality {
  /** 0 = sleepy, 1 = relentless. */
  aggression: number;
  /** Seconds until the next decision. */
  cooldown: number;
}

export interface EmpireStats {
  captured: number;
  lost: number;
  battlesWon: number;
  battlesLost: number;
  /** Units sent into battle, of every type. */
  unitsSent: number;
  peakShare: number;
}

export interface Empire {
  /** Index of the founding territory; also the empire's id. */
  index: number;
  isPlayer: boolean;
  alive: boolean;
  /** Empire that took the last territory, once eliminated. */
  eliminatedBy: number | null;
  /** Units at home, ready to attack or defend. They only grow by buying (and survivors coming home). */
  army: Units;
  /** Gold in the treasury. */
  gold: number;
  territories: number[];
  /** How many of `territories` are playable countries (the win condition counts these). */
  countries: number;
  /** Cities across all owned territories. */
  cities: number;
  /** Ids of historical empires this empire has formed, oldest first; the last one names it. */
  formed: string[];
  /** Gold per second: `GOLD_PER_CITY` × cities, plus `FORMED_INCOME_BONUS` per formed empire. */
  income: number;
  /** The shop stops when the army at home is worth this much gold. */
  armyCap: number;
  /** The treasury stops filling here: the price of one full army. */
  goldCap: number;
  /** Sum of (weight + 1) over owned territories, used to split pool reinforcements. */
  defenseWeight: number;
  areaKm2: number;
  ai: AiPersonality | null;
  stats: EmpireStats;
}

export interface Army {
  id: number;
  empire: number;
  target: number;
  mode: AttackMode;
  units: Units;
  route: Route;
  elapsed: number;
}

export type GameEvent =
  | { type: "launch"; army: Army }
  | { type: "capture"; territory: number; from: number; to: number; at: Point }
  | { type: "repelled"; territory: number; attacker: number; defender: number; at: Point }
  /** Ships or jets beat the defence but brought no ground troops: the garrison is gone, the land isn't taken. */
  | { type: "shattered"; territory: number; attacker: number; defender: number; at: Point }
  | { type: "eliminated"; empire: number; by: number }
  | { type: "formed"; empire: number; historic: string };

/** You win by ruling every playable country; you lose only when your last land falls. */
export type GameStatus = { kind: "playing" } | { kind: "won" } | { kind: "lost"; by: number };

export interface GameState {
  world: World;
  routing: Routing;
  rng: Rng;
  time: number;
  /** Owning empire per territory, or NEUTRAL. */
  owner: Int16Array;
  garrison: Float64Array;
  /** Indexed by founding territory; `null` for unclaimed land, which founds no empire. */
  empires: Array<Empire | null>;
  armies: Army[];
  events: GameEvent[];
  player: number | null;
  status: GameStatus;
  nextArmyId: number;
}

export interface GameOptions {
  world: World;
  routing: Routing;
  /** Territory index the player starts as, or `null` for an all-AI attract-mode game. */
  player: number | null;
  seed: number;
}

function emptyStats(): EmpireStats {
  return { captured: 0, lost: 0, battlesWon: 0, battlesLost: 0, unitsSent: 0, peakShare: 0 };
}

export function createGame({ world, routing, player, seed }: GameOptions): GameState {
  const rng = createRng(seed);
  const count = world.territories.length;
  const owner = new Int16Array(count).fill(NEUTRAL);
  const garrison = new Float64Array(count);
  const maxWeight = Math.max(...world.territories.map((t) => t.weight));
  const empires = world.territories.map((t): Empire | null => {
    garrison[t.index] = t.garrisonCap;
    if (!t.playable) return null;
    owner[t.index] = t.index;
    const isPlayer = t.index === player;
    // Bigger countries are likelier to be expansionist, but anyone can surprise you.
    const ambition = 0.25 + 0.45 * (t.weight / maxWeight) + rng.range(-0.15, 0.35);
    const aggression = Math.min(1, Math.max(0.05, rng.next() < 0.35 ? ambition + 0.3 : ambition * 0.5));
    return {
      index: t.index,
      isPlayer,
      alive: true,
      eliminatedBy: null,
      army: { ...noUnits(), infantry: Math.round(isPlayer ? PLAYER_START_INFANTRY : rng.range(0, AI_START_INFANTRY)) },
      gold: isPlayer ? PLAYER_START_GOLD : 0,
      territories: [t.index],
      countries: 0,
      cities: 0,
      formed: [],
      income: 0,
      armyCap: 0,
      goldCap: 0,
      defenseWeight: 0,
      areaKm2: 0,
      ai: isPlayer ? null : { aggression, cooldown: rng.range(2, 9) },
      stats: emptyStats(),
    };
  });
  const state: GameState = {
    world,
    routing,
    rng,
    time: 0,
    owner,
    garrison,
    empires,
    armies: [],
    events: [],
    player,
    status: { kind: "playing" },
    nextArmyId: 1,
  };
  for (const empire of empires) if (empire) refreshEmpire(state, empire);
  return state;
}

/** Recompute derived empire numbers after its territory list changes. */
export function refreshEmpire(state: GameState, empire: Empire): void {
  let cities = 0;
  let countries = 0;
  let defenseWeight = 0;
  let area = 0;
  for (const index of empire.territories) {
    const t = state.world.territories[index]!;
    cities += t.cities.length;
    if (t.playable) countries += 1;
    defenseWeight += t.weight + 1;
    area += t.areaKm2;
  }
  empire.cities = cities;
  empire.countries = countries;
  empire.income = incomeOf(cities) * incomeMultiplier(empire);
  empire.defenseWeight = defenseWeight;
  empire.areaKm2 = area;
  empire.armyCap = armyCapOf(empire.income, empire.isPlayer);
  empire.goldCap = empire.armyCap;
  empire.stats.peakShare = Math.max(empire.stats.peakShare, area / state.world.totalAreaKm2);
}

/** Bonus from historical empires formed: ×1.25 for one, ×1.5 for two… */
export function incomeMultiplier(empire: Empire): number {
  return 1 + FORMED_INCOME_BONUS * empire.formed.length;
}

export type BuyBlock = "dead" | "broke" | "full";

/** How many of `kind` one press of its shop button buys: infantry come by the hundred. */
export function batchOf(kind: UnitKind): number {
  return kind === "infantry" ? INFANTRY_BATCH : 1;
}

/** Why `empire` can't buy even one `kind` right now, or `null` if it can. */
export function buyBlock(state: GameState, empire: Empire, kind: UnitKind): BuyBlock | null {
  if (!empire.alive || state.status.kind !== "playing") return "dead";
  if (unitsValue(empire.army) + UNIT_COST[kind] > empire.armyCap) return "full";
  if (empire.gold < UNIT_COST[kind]) return "broke";
  return null;
}

/** Buy up to `count` of `kind`, as many as gold and the army cap allow. Returns how many were bought. */
export function buyUnits(state: GameState, empire: number, kind: UnitKind, count: number): number {
  const e = state.empires[empire];
  if (!e || buyBlock(state, e, kind) !== null) return 0;
  const price = UNIT_COST[kind];
  const room = Math.floor((e.armyCap - unitsValue(e.army)) / price);
  const bought = Math.max(0, Math.min(Math.floor(count), Math.floor(e.gold / price), room));
  e.gold -= bought * price;
  e.army[kind] += bought;
  return bought;
}

/** One press of a shop button: one tank, warship or jet, or up to `INFANTRY_BATCH` infantry. */
export function buyUnit(state: GameState, empire: number, kind: UnitKind): number {
  return buyUnits(state, empire, kind, batchOf(kind));
}

export function landShare(state: GameState, empire: number): number {
  const e = state.empires[empire];
  return e ? e.areaKm2 / state.world.totalAreaKm2 : 0;
}

/** Reinforcements the owner's banked army sends to defend `territory`. */
export function reinforcementsFor(state: GameState, territory: number): number {
  const ownerIndex = state.owner[territory]!;
  if (ownerIndex === NEUTRAL) return 0;
  const empire = state.empires[ownerIndex];
  if (!empire || empire.defenseWeight === 0) return 0;
  const t = state.world.territories[territory]!;
  return POOL_DEFENSE_SHARE * defencePower(empire.army, !t.landlocked) * ((t.weight + 1) / empire.defenseWeight);
}

export function defenseOf(state: GameState, territory: number): number {
  return state.garrison[territory]! + reinforcementsFor(state, territory);
}

/**
 * How `empire` could reach `target` at all, best first: over a land border it holds,
 * across the sea (both coasts, neither landlocked), or within jet range. `null` when
 * it's yours or out of every range. Air needs jets to use; see `attackModeFor`.
 */
export function reachOf(state: GameState, empire: number, target: number): AttackMode | null {
  if (state.owner[target] === empire) return null;
  const owns = (n: number): boolean => state.owner[n] === empire;
  for (const mode of ["land", "sea", "air"] as const) if (launchSources(state.world, target, mode).some(owns)) return mode;
  return null;
}

/** Lands an attack on `target` by `mode` may launch from (whoever owns them). */
export function launchSources(world: World, target: number, mode: AttackMode): readonly number[] {
  const t = world.territories[target]!;
  if (mode === "land") return t.landLinks;
  if (mode === "sea") return t.landlocked ? [] : t.seaLinks.filter((n) => !world.territories[n]!.landlocked);
  return [...t.links, ...t.airLinks];
}

/** The way `empire` would attack `target` now: like `reachOf`, but air strikes need at least one jet. */
export function attackModeFor(state: GameState, empire: number, target: number): AttackMode | null {
  const mode = reachOf(state, empire, target);
  return mode === "air" && (state.empires[empire]?.army.jet ?? 0) < 1 ? null : mode;
}

export function canReach(state: GameState, empire: number, target: number): boolean {
  return attackModeFor(state, empire, target) !== null;
}

/**
 * Every land `empire` can attack right now, with how. Jet range only counts once it
 * owns a jet, unless `withAir` says to count it anyway (to decide whether to buy one).
 */
export function targetsByMode(state: GameState, empire: number, withAir?: boolean): Map<number, AttackMode> {
  const result = new Map<number, AttackMode>();
  const e = state.empires[empire];
  if (!e) return result;
  const world = state.world.territories;
  const rank: Record<AttackMode, number> = { land: 3, sea: 2, air: 1 };
  const offer = (target: number, mode: AttackMode): void => {
    if (state.owner[target] === empire) return;
    const current = result.get(target);
    if (current === undefined || rank[mode] > rank[current]) result.set(target, mode);
  };
  const hasJets = withAir ?? e.army.jet >= 1;
  for (const index of e.territories) {
    const t = world[index]!;
    for (const n of t.landLinks) offer(n, "land");
    for (const n of t.seaLinks) offer(n, !t.landlocked && !world[n]!.landlocked ? "sea" : "air");
    if (hasJets) for (const n of t.airLinks) offer(n, "air");
  }
  if (!hasJets) for (const [target, mode] of result) if (mode === "air") result.delete(target);
  return result;
}

export function reachableTargets(state: GameState, empire: number): Set<number> {
  return new Set(targetsByMode(state, empire).keys());
}

/** Attack power already marching on `target` from `empire`. */
export function powerEnRoute(state: GameState, empire: number, target: number): number {
  let total = 0;
  for (const army of state.armies) if (army.empire === empire && army.target === target) total += attackPower(army.units, army.mode);
  return total;
}

export type AttackPlan = { mode: AttackMode; order: Units; power: number } | { mode: AttackMode | null; problem: OrderProblem | "out-of-reach" };

/** What sending `fraction` of the army at `target` would launch, or why it can't. */
export function planAttack(state: GameState, empire: number, target: number, fraction: number): AttackPlan {
  const e = state.empires[empire];
  const mode = reachOf(state, empire, target);
  if (!e || mode === null) return { mode: null, problem: "out-of-reach" };
  const order = orderFor(e.army, mode, fraction);
  if (typeof order === "string") return { mode, problem: order };
  return { mode, order, power: attackPower(order, mode) };
}

/** Launch `fraction` of every unit that can join, at `target`. Returns `null` if the order is invalid. */
export function sendArmy(state: GameState, empire: number, target: number, fraction: number): Army | null {
  const e = state.empires[empire];
  if (!e || !e.alive || state.status.kind !== "playing") return null;
  const plan = planAttack(state, empire, target, fraction);
  if ("problem" in plan) return null;
  const route = state.routing.route(state, empire, target, plan.mode);
  if (!route) return null;
  subtractUnits(e.army, plan.order);
  e.stats.unitsSent += totalUnits(plan.order);
  const army: Army = { id: state.nextArmyId++, empire, target, mode: plan.mode, units: plan.order, route, elapsed: 0 };
  state.armies.push(army);
  state.events.push({ type: "launch", army });
  return army;
}

/** Hand `territory` to empire `to` (captures use this; tests and dev tools grant land with it). */
export function transferTerritory(state: GameState, territory: number, to: number): void {
  const fromIndex = state.owner[territory]!;
  const from = fromIndex === NEUTRAL ? null : state.empires[fromIndex];
  const gainer = state.empires[to]!;
  state.owner[territory] = to;
  gainer.territories.push(territory);
  gainer.stats.captured += 1;
  refreshEmpire(state, gainer);
  if (!from) return;
  from.territories = from.territories.filter((t) => t !== territory);
  from.stats.lost += 1;
  refreshEmpire(state, from);
  if (from.territories.length === 0) {
    from.alive = false;
    from.army = noUnits();
    from.gold = 0;
    from.eliminatedBy = to;
    state.events.push({ type: "eliminated", empire: from.index, by: to });
  }
}

/** The defender's banked units lose `power` of defence, every type that helped in proportion. */
function takeDefenceLoss(defender: Empire, power: number, coastal: boolean): void {
  const total = defencePower(defender.army, coastal);
  if (total <= 0 || power <= 0) return;
  const kept = Math.max(0, 1 - power / total);
  for (const kind of UNIT_KINDS) if (kind !== "ship" || coastal) defender.army[kind] *= kept;
}

function resolveArrival(state: GameState, army: Army): void {
  const attacker = state.empires[army.empire];
  if (!attacker?.alive) return;
  const target = army.target;
  const defenderIndex = state.owner[target]!;
  if (defenderIndex === army.empire) {
    // Someone else's army already took it for us: the units come home.
    addUnits(attacker.army, army.units);
    return;
  }
  const defender = defenderIndex === NEUTRAL ? null : state.empires[defenderIndex]!;
  const territory = state.world.territories[target]!;
  const cap = territory.garrisonCap;
  const result = resolveAttack(
    army.units,
    army.mode,
    state.garrison[target]!,
    reinforcementsFor(state, target),
    cap,
    cap * CAPTURE_GARRISON_SHARE,
  );
  if (defender) takeDefenceLoss(defender, result.defenderPoolLoss, !territory.landlocked);
  state.garrison[target] = result.garrison;
  addUnits(attacker.army, result.returning);
  const at = army.route.to;
  if (result.outcome === "captured") {
    attacker.stats.battlesWon += 1;
    state.events.push({ type: "capture", territory: target, from: defenderIndex, to: army.empire, at });
    transferTerritory(state, target, army.empire);
  } else if (result.outcome === "shattered") {
    attacker.stats.battlesWon += 1;
    state.events.push({ type: "shattered", territory: target, attacker: army.empire, defender: defenderIndex, at });
  } else {
    attacker.stats.battlesLost += 1;
    state.events.push({ type: "repelled", territory: target, attacker: army.empire, defender: defenderIndex, at });
  }
}

export type AiThink = (state: GameState, empire: Empire) => void;

/** Advance the simulation by `dt` seconds. */
export function tick(state: GameState, dt: number, think: AiThink): void {
  if (state.status.kind !== "playing") return;
  state.time += dt;

  for (const empire of state.empires) {
    if (!empire?.alive) continue;
    if (empire.gold < empire.goldCap) empire.gold = Math.min(empire.goldCap, empire.gold + empire.income * dt);
    // Survivors coming home (or a shrinking empire) can overfill an army; the excess drifts away.
    const value = unitsValue(empire.army);
    if (value > empire.armyCap) empire.army = scaleUnits(empire.army, Math.max(empire.armyCap / value, 1 - 0.02 * dt));
  }

  const territories = state.world.territories;
  const leader = moraleLeader(state);
  for (let i = 0; i < territories.length; i++) {
    const cap = territories[i]!.garrisonCap;
    const g = state.garrison[i]!;
    const owner = state.owner[i]!;
    if (leader !== null && owner !== leader && owner !== state.player) {
      // Demoralised: the garrison drains towards its floor and stops refilling.
      const floor = cap * MORALE_GARRISON_FLOOR;
      if (g > floor) state.garrison[i] = Math.max(floor, g - cap * MORALE_DECAY_PER_SECOND * dt);
    } else if (g < cap) state.garrison[i] = Math.min(cap, g + (cap / GARRISON_REFILL_SECONDS) * dt);
  }

  const arrived: Army[] = [];
  state.armies = state.armies.filter((army) => {
    army.elapsed += dt;
    if (army.elapsed < army.route.seconds) return true;
    arrived.push(army);
    return false;
  });
  for (const army of arrived) resolveArrival(state, army);

  for (const empire of state.empires) {
    if (!empire?.alive || !empire.ai) continue;
    empire.ai.cooldown -= dt;
    if (empire.ai.cooldown <= 0) think(state, empire);
  }

  updateStatus(state);
}

/**
 * The empire that has broken the world's will to resist, if any: once it holds
 * `MORALE_LEADER_SHARE` of the land or of the playable countries, every other AI's
 * (and unclaimed land's) garrisons erode. Counting countries too matters because five
 * giants hold almost half the land: an empire of 130 countries is dominant even
 * while Russia and the Americas still stand. The player never loses heart.
 */
export function moraleLeader(state: GameState): number | null {
  const { totalAreaKm2, playableCount } = state.world;
  for (const empire of state.empires) {
    if (!empire?.alive) continue;
    if (empire.areaKm2 >= totalAreaKm2 * MORALE_LEADER_SHARE || empire.countries >= playableCount * MORALE_LEADER_SHARE) return empire.index;
  }
  return null;
}

function updateStatus(state: GameState): void {
  if (state.player === null) return;
  const player = state.empires[state.player]!;
  if (!player.alive) {
    state.status = { kind: "lost", by: player.eliminatedBy ?? NEUTRAL };
    return;
  }
  if (player.countries === state.world.playableCount) state.status = { kind: "won" };
}

export function isInGracePeriod(state: GameState): boolean {
  return state.time < AI_GRACE_SECONDS;
}
