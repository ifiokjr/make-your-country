import { NEUTRAL, refreshEmpire, type AiPersonality, type Army, type Empire, type EmpireStats, type GameState, type Point, type Routing } from "./game.ts";
import { historicById } from "./empires.ts";
import { createRng } from "./rng.ts";
import type { World } from "./world.ts";

/**
 * Saved-game format. Bump `SAVE_VERSION` whenever the shape or meaning changes;
 * older saves are then ignored rather than misread.
 */
export const SAVE_VERSION = 2;

interface SavedEmpire {
  alive: boolean;
  eliminatedBy: number | null;
  troops: number;
  money: number;
  territories: number[];
  formed: string[];
  ai: AiPersonality | null;
  stats: EmpireStats;
}

interface SavedArmy {
  id: number;
  empire: number;
  target: number;
  troops: number;
  elapsed: number;
  source: number;
  from: [number, number];
  to: [number, number];
  seconds: number;
}

export interface SaveData {
  version: typeof SAVE_VERSION;
  /** Fingerprint of the territory list, so a save never loads into a different map. */
  world: string;
  savedAt: number;
  player: number;
  time: number;
  rng: number;
  nextArmyId: number;
  owner: number[];
  garrison: number[];
  /** Indexed like `GameState.empires`. */
  empires: Array<SavedEmpire | null>;
  armies: SavedArmy[];
}

/** Stable fingerprint of a world's territory order (indices are what saves store). */
export function worldFingerprint(world: World): string {
  let hash = 2166136261;
  for (const t of world.territories) {
    for (let i = 0; i < t.id.length; i++) hash = Math.imul(hash ^ t.id.charCodeAt(i), 16777619);
    hash = Math.imul(hash ^ 0x2c, 16777619);
  }
  return `${world.territories.length}:${(hash >>> 0).toString(36)}`;
}

/** Snapshot a game in progress. Returns `null` for games that cannot be resumed. */
export function serializeGame(state: GameState, savedAt: number): SaveData | null {
  if (state.player === null || state.status.kind !== "playing") return null;
  return {
    version: SAVE_VERSION,
    world: worldFingerprint(state.world),
    savedAt,
    player: state.player,
    time: state.time,
    rng: state.rng.state(),
    nextArmyId: state.nextArmyId,
    owner: Array.from(state.owner),
    garrison: Array.from(state.garrison),
    empires: state.empires.map((e) =>
      e
        ? {
            alive: e.alive,
            eliminatedBy: e.eliminatedBy,
            troops: e.troops,
            money: e.money,
            territories: [...e.territories],
            formed: [...e.formed],
            ai: e.ai ? { ...e.ai } : null,
            stats: { ...e.stats },
          }
        : null,
    ),
    armies: state.armies.map((a) => ({
      id: a.id,
      empire: a.empire,
      target: a.target,
      troops: a.troops,
      elapsed: a.elapsed,
      source: a.route.source,
      from: [a.route.from[0], a.route.from[1]],
      to: [a.route.to[0], a.route.to[1]],
      seconds: a.route.seconds,
    })),
  };
}

// ---------- Parsing untrusted JSON ----------

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isIndex(value: unknown, count: number): value is number {
  return Number.isInteger(value) && typeof value === "number" && value >= 0 && value < count;
}

function isPoint(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(isFiniteNumber);
}

const STAT_KEYS = ["captured", "lost", "battlesWon", "battlesLost", "troopsSent", "peakShare"] as const;

function parseStats(value: unknown): EmpireStats | null {
  if (!isRecord(value)) return null;
  const stats: Partial<Record<(typeof STAT_KEYS)[number], number>> = {};
  for (const key of STAT_KEYS) {
    const n = value[key];
    if (!isFiniteNumber(n)) return null;
    stats[key] = n;
  }
  const { captured, lost, battlesWon, battlesLost, troopsSent, peakShare } = stats;
  if (captured === undefined || lost === undefined || battlesWon === undefined || battlesLost === undefined || troopsSent === undefined || peakShare === undefined) return null;
  return { captured, lost, battlesWon, battlesLost, troopsSent, peakShare };
}

function parseEmpire(value: unknown, count: number): SavedEmpire | null {
  if (!isRecord(value)) return null;
  const { alive, eliminatedBy, troops, money, territories, formed, ai } = value;
  if (typeof alive !== "boolean" || !isFiniteNumber(troops) || troops < 0 || !isFiniteNumber(money) || money < 0) return null;
  if (eliminatedBy !== null && !isIndex(eliminatedBy, count) && eliminatedBy !== NEUTRAL) return null;
  if (!Array.isArray(territories) || !territories.every((t) => isIndex(t, count))) return null;
  if (!Array.isArray(formed) || !formed.every((id): id is string => typeof id === "string" && historicById.has(id))) return null;
  let personality: AiPersonality | null = null;
  if (ai !== null) {
    if (!isRecord(ai) || !isFiniteNumber(ai.aggression) || !isFiniteNumber(ai.cooldown)) return null;
    personality = { aggression: ai.aggression, cooldown: ai.cooldown };
  }
  const stats = parseStats(value.stats);
  if (!stats) return null;
  return { alive, eliminatedBy, troops, money, territories, formed, ai: personality, stats };
}

function parseArmy(value: unknown, count: number): SavedArmy | null {
  if (!isRecord(value)) return null;
  const { id, empire, target, troops, elapsed, source, from, to, seconds } = value;
  if (!Number.isInteger(id) || typeof id !== "number") return null;
  if (!isIndex(empire, count) || !isIndex(target, count) || !isIndex(source, count)) return null;
  if (!isFiniteNumber(troops) || !isFiniteNumber(elapsed) || !isFiniteNumber(seconds) || !isPoint(from) || !isPoint(to)) return null;
  return { id, empire, target, troops, elapsed, source, from, to, seconds };
}

/** Validate a parsed JSON value as a save for `world`; anything unreadable yields `null`. */
export function parseSave(value: unknown, world: World): SaveData | null {
  if (!isRecord(value) || value.version !== SAVE_VERSION || value.world !== worldFingerprint(world)) return null;
  const count = world.territories.length;
  const { savedAt, player, time, rng, nextArmyId, owner, garrison, empires, armies } = value;
  if (!isFiniteNumber(savedAt) || !isIndex(player, count) || !isFiniteNumber(time) || !isFiniteNumber(rng) || !Number.isInteger(nextArmyId)) return null;
  if (typeof nextArmyId !== "number") return null;
  if (!Array.isArray(owner) || owner.length !== count || !owner.every((o) => o === NEUTRAL || isIndex(o, count))) return null;
  if (!Array.isArray(garrison) || garrison.length !== count || !garrison.every(isFiniteNumber)) return null;
  if (!Array.isArray(empires) || empires.length !== count || !Array.isArray(armies)) return null;
  const parsedEmpires: Array<SavedEmpire | null> = [];
  for (const e of empires) {
    if (e === null) {
      parsedEmpires.push(null);
      continue;
    }
    const parsed = parseEmpire(e, count);
    if (!parsed) return null;
    parsedEmpires.push(parsed);
  }
  const parsedArmies: SavedArmy[] = [];
  for (const a of armies) {
    const parsed = parseArmy(a, count);
    if (!parsed) return null;
    parsedArmies.push(parsed);
  }
  return {
    version: SAVE_VERSION,
    world: worldFingerprint(world),
    savedAt,
    player,
    time,
    rng,
    nextArmyId,
    owner,
    garrison,
    empires: parsedEmpires,
    armies: parsedArmies,
  };
}

/** Rebuild a live game from a validated save. Returns `null` if the save is internally inconsistent. */
export function restoreGame(data: SaveData, world: World, routing: Routing): GameState | null {
  const count = world.territories.length;
  const empires = data.empires.map((saved, index): Empire | null => {
    const playable = world.territories[index]!.playable;
    if (!saved) return null;
    if (!playable) return null;
    return {
      index,
      isPlayer: index === data.player,
      alive: saved.alive,
      eliminatedBy: saved.eliminatedBy,
      troops: saved.troops,
      money: saved.money,
      territories: [...saved.territories],
      countries: 0,
      cities: 0,
      formed: [...saved.formed],
      income: 0,
      troopCap: 0,
      moneyCap: 0,
      defenseWeight: 0,
      areaKm2: 0,
      ai: index === data.player ? null : saved.ai,
      stats: { ...saved.stats },
    };
  });
  const player = empires[data.player];
  if (!player?.alive) return null;
  // Ownership and territory lists must agree, or the save is corrupt.
  const owner = Int16Array.from(data.owner);
  for (let t = 0; t < count; t++) {
    const o = owner[t]!;
    if (o !== NEUTRAL && !empires[o]?.territories.includes(t)) return null;
  }
  for (const e of empires) if (e && e.territories.some((t) => owner[t] !== e.index)) return null;
  if (empires.some((e, i) => e === null && world.territories[i]!.playable)) return null;

  const armies: Army[] = data.armies.map((a) => {
    const from: Point = [a.from[0], a.from[1]];
    const to: Point = [a.to[0], a.to[1]];
    return { id: a.id, empire: a.empire, target: a.target, troops: a.troops, elapsed: a.elapsed, route: { source: a.source, from, to, seconds: a.seconds } };
  });
  const state: GameState = {
    world,
    routing,
    rng: createRng(data.rng),
    time: data.time,
    owner,
    garrison: Float64Array.from(data.garrison),
    empires,
    armies,
    events: [],
    player: data.player,
    status: { kind: "playing" },
    nextArmyId: data.nextArmyId,
  };
  for (const e of empires) if (e) refreshEmpire(state, e);
  return state;
}
