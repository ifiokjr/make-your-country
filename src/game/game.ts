import {
  AI_GRACE_SECONDS,
  CAPTURE_GARRISON_SHARE,
  FORMED_INCOME_BONUS,
  GARRISON_REFILL_SECONDS,
  MORALE_DECAY_PER_SECOND,
  MORALE_GARRISON_FLOOR,
  MORALE_LEADER_SHARE,
  PLAYER_START_MONEY,
  POOL_DEFENSE_SHARE,
  RECRUIT_COST,
  RECRUIT_TROOPS,
  incomeOf,
  moneyCapOf,
  poolCapOf,
} from "./balance.ts";
import { resolveBattle } from "./combat.ts";
import { createRng, type Rng } from "./rng.ts";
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
  route(state: GameState, empire: number, target: number): Route | null;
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
  troopsSent: number;
  peakShare: number;
}

export interface Empire {
  /** Index of the founding territory; also the empire's id. */
  index: number;
  isPlayer: boolean;
  alive: boolean;
  /** Empire that took the last territory, once eliminated. */
  eliminatedBy: number | null;
  /** Troops ready to march or defend. They only grow by recruiting (and battle refunds). */
  troops: number;
  /** Coins in the treasury. */
  money: number;
  territories: number[];
  /** How many of `territories` are playable countries (the win condition counts these). */
  countries: number;
  /** Cities across all owned territories. */
  cities: number;
  /** Ids of historical empires this empire has formed, oldest first; the last one names it. */
  formed: string[];
  /** Coins per second: `MONEY_PER_CITY` × cities, plus `FORMED_INCOME_BONUS` per formed empire. */
  income: number;
  /** Recruit stops at this many troops. */
  troopCap: number;
  /** The treasury stops filling at this many coins. */
  moneyCap: number;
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
  troops: number;
  route: Route;
  elapsed: number;
}

export type GameEvent =
  | { type: "launch"; army: Army }
  | { type: "capture"; territory: number; from: number; to: number; at: Point }
  | { type: "repelled"; territory: number; attacker: number; defender: number; at: Point }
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
  return { captured: 0, lost: 0, battlesWon: 0, battlesLost: 0, troopsSent: 0, peakShare: 0 };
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
      troops: isPlayer ? 25 : rng.range(0, 20),
      money: isPlayer ? PLAYER_START_MONEY : 0,
      territories: [t.index],
      countries: 0,
      cities: 0,
      formed: [],
      income: 0,
      troopCap: 0,
      moneyCap: 0,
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
  empire.troopCap = poolCapOf(empire.income, empire.isPlayer);
  empire.moneyCap = moneyCapOf(empire.troopCap);
  empire.stats.peakShare = Math.max(empire.stats.peakShare, area / state.world.totalAreaKm2);
}

/** Bonus from historical empires formed: ×1.25 for one, ×1.5 for two… */
export function incomeMultiplier(empire: Empire): number {
  return 1 + FORMED_INCOME_BONUS * empire.formed.length;
}

export type RecruitBlock = "dead" | "broke" | "full";

/** Why `empire` can't recruit right now, or `null` if it can. */
export function recruitBlock(state: GameState, empire: Empire): RecruitBlock | null {
  if (!empire.alive || state.status.kind !== "playing") return "dead";
  if (empire.troops + RECRUIT_TROOPS > empire.troopCap) return "full";
  if (empire.money < RECRUIT_COST) return "broke";
  return null;
}

/** Buy one batch of `RECRUIT_TROOPS` for `RECRUIT_COST` coins. Returns whether it was bought. */
export function recruit(state: GameState, empire: number): boolean {
  const e = state.empires[empire];
  if (!e || recruitBlock(state, e) !== null) return false;
  e.money -= RECRUIT_COST;
  e.troops += RECRUIT_TROOPS;
  return true;
}

/** Recruit as many batches as money and the army cap allow. Returns how many were bought. */
export function recruitAll(state: GameState, empire: number): number {
  let bought = 0;
  while (recruit(state, empire)) bought += 1;
  return bought;
}

export function landShare(state: GameState, empire: number): number {
  const e = state.empires[empire];
  return e ? e.areaKm2 / state.world.totalAreaKm2 : 0;
}

/** Reinforcements the owner's pool sends to defend `territory`. */
export function reinforcementsFor(state: GameState, territory: number): number {
  const ownerIndex = state.owner[territory]!;
  if (ownerIndex === NEUTRAL) return 0;
  const empire = state.empires[ownerIndex];
  if (!empire || empire.defenseWeight === 0) return 0;
  const t = state.world.territories[territory]!;
  return POOL_DEFENSE_SHARE * empire.troops * ((t.weight + 1) / empire.defenseWeight);
}

export function defenseOf(state: GameState, territory: number): number {
  return state.garrison[territory]! + reinforcementsFor(state, territory);
}

/** Can `empire` launch an attack on `target` (it borders or is within sea range of the empire)? */
export function canReach(state: GameState, empire: number, target: number): boolean {
  if (state.owner[target] === empire) return false;
  return state.world.territories[target]!.links.some((n) => state.owner[n] === empire);
}

export function reachableTargets(state: GameState, empire: number): Set<number> {
  const result = new Set<number>();
  const e = state.empires[empire];
  if (!e) return result;
  for (const index of e.territories) {
    for (const n of state.world.territories[index]!.links) if (state.owner[n] !== empire) result.add(n);
  }
  return result;
}

/** Troops currently marching towards `target` from `empire`. */
export function troopsEnRoute(state: GameState, empire: number, target: number): number {
  let total = 0;
  for (const army of state.armies) if (army.empire === empire && army.target === target) total += army.troops;
  return total;
}

/** Launch `fraction` of an empire's banked troops at `target`. Returns `null` if the order is invalid. */
export function sendArmy(state: GameState, empire: number, target: number, fraction: number): Army | null {
  const e = state.empires[empire];
  if (!e || !e.alive || state.status.kind !== "playing") return null;
  if (!canReach(state, empire, target)) return null;
  const troops = Math.floor(e.troops * Math.min(1, Math.max(0, fraction)));
  if (troops < 1) return null;
  const route = state.routing.route(state, empire, target);
  if (!route) return null;
  e.troops -= troops;
  e.stats.troopsSent += troops;
  const army: Army = { id: state.nextArmyId++, empire, target, troops, route, elapsed: 0 };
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
    from.troops = 0;
    from.money = 0;
    from.eliminatedBy = to;
    state.events.push({ type: "eliminated", empire: from.index, by: to });
  }
}

function resolveArrival(state: GameState, army: Army): void {
  const attacker = state.empires[army.empire];
  if (!attacker?.alive) return;
  const target = army.target;
  const defenderIndex = state.owner[target]!;
  if (defenderIndex === army.empire) {
    // Someone else's army already took it for us: the troops reinforce the pool.
    attacker.troops += army.troops;
    return;
  }
  const defender = defenderIndex === NEUTRAL ? null : state.empires[defenderIndex]!;
  const reinforcements = reinforcementsFor(state, target);
  const cap = state.world.territories[target]!.garrisonCap;
  const result = resolveBattle(army.troops, state.garrison[target]!, reinforcements, cap, cap * CAPTURE_GARRISON_SHARE);
  if (defender) defender.troops = Math.max(0, defender.troops - result.defenderPoolLoss);
  state.garrison[target] = result.garrison;
  if (result.captured) {
    attacker.troops += result.attackerRefund;
    attacker.stats.battlesWon += 1;
    state.events.push({ type: "capture", territory: target, from: defenderIndex, to: army.empire, at: army.route.to });
    transferTerritory(state, target, army.empire);
  } else {
    attacker.stats.battlesLost += 1;
    state.events.push({ type: "repelled", territory: target, attacker: army.empire, defender: defenderIndex, at: army.route.to });
  }
}

export type AiThink = (state: GameState, empire: Empire) => void;

/** Advance the simulation by `dt` seconds. */
export function tick(state: GameState, dt: number, think: AiThink): void {
  if (state.status.kind !== "playing") return;
  state.time += dt;

  for (const empire of state.empires) {
    if (!empire?.alive) continue;
    if (empire.money < empire.moneyCap) empire.money = Math.min(empire.moneyCap, empire.money + empire.income * dt);
    // Battle refunds can overfill an army; the excess drifts home.
    if (empire.troops > empire.troopCap) empire.troops = Math.max(empire.troopCap, empire.troops - empire.troops * 0.02 * dt);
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
