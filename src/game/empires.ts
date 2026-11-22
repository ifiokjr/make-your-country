/**
 * Formable historical empires. Own every core land of one and you may proclaim it:
 * your flag becomes its historical flag (still stretched over everything you rule),
 * your title becomes its name, and your income grows by `FORMED_INCOME_BONUS`.
 * Each can be formed once per game, by whoever gets there first.
 *
 * Core lists name today's countries that lay at the heart of each empire, kept to
 * 3–8 so they are goals rather than chores. Flags live in `public/empire-flags/`:
 * simple hand-drawn SVGs of public-domain historical designs. Where an empire had no
 * flag in the modern sense, `flagNote` says which banner or emblem stands in for one.
 *
 * Deliberately absent: Nazi Germany / the Third Reich and its symbols, the
 * Reichskriegsflagge, and the Rising Sun war flag. `tests/empires.test.ts` guards this.
 */
import { NEUTRAL, refreshEmpire, type Empire, type GameState } from "./game.ts";
import { empireTitle } from "./titles.ts";

export interface HistoricEmpire {
  id: string;
  name: string;
  /** Today's lands that made up its heart (territory ids). */
  cores: readonly string[];
  /** Another historical empire the same ruler must have formed first. */
  requires: string | null;
  /** Which flag or banner we draw, and why. */
  flagNote: string;
}

export const HISTORIC_EMPIRES: readonly HistoricEmpire[] = [
  {
    id: "united-kingdom",
    name: "United Kingdom",
    cores: ["ENG", "SCT", "WLS", "NIR"],
    requires: null,
    flagNote: "The Union Flag (1801).",
  },
  {
    id: "british-empire",
    name: "British Empire",
    // The largest dominions and possessions, from the Raj to the Cape.
    cores: ["IND", "CAN", "AUS", "NZL", "ZAF", "EGY"],
    requires: "united-kingdom",
    flagNote: "The Red Ensign, flown by British merchant ships across the Empire, so it differs from the UK's Union Flag.",
  },
  {
    id: "roman-empire",
    name: "Roman Empire",
    cores: ["ITA", "GRC", "TUR", "EGY", "ESP", "FRA", "TUN"],
    requires: null,
    flagNote: "No national flag existed; a crimson legionary vexillum lettered SPQR in gold.",
  },
  {
    id: "german-empire",
    name: "German Empire",
    // 1871–1918: Germany plus lands it then held (Prussian Poland, Alsace–Lorraine,
    // North Schleswig, the Memel Territory).
    cores: ["DEU", "POL", "FRA", "DNK", "LTU"],
    requires: null,
    flagNote: "The black-white-red imperial tricolour (1867–1918). Not the Reichskriegsflagge.",
  },
  {
    id: "austro-hungarian-empire",
    name: "Austro-Hungarian Empire",
    cores: ["AUT", "HUN", "CZE", "SVK", "HRV", "SVN", "BIH"],
    requires: null,
    flagNote: "The Habsburg black-and-gold, the dynasty's colours; the Dual Monarchy had no single national flag.",
  },
  {
    id: "russian-empire",
    name: "Russian Empire",
    cores: ["RUS", "UKR", "BLR", "FIN", "KAZ", "GEO"],
    requires: null,
    flagNote: "The black-yellow-white imperial tricolour (1858–1883).",
  },
  {
    id: "ottoman-empire",
    name: "Ottoman Empire",
    cores: ["TUR", "GRC", "BGR", "SYR", "IRQ", "EGY", "SAU"],
    requires: null,
    flagNote: "The red flag with white crescent and star (1844–1922).",
  },
  {
    id: "spanish-empire",
    name: "Spanish Empire",
    cores: ["ESP", "MEX", "PER", "COL", "ARG", "PHL", "CUB"],
    requires: null,
    flagNote: "The Cross of Burgundy, the Empire's flag overseas (1506–1785).",
  },
  {
    id: "mongol-empire",
    name: "Mongol Empire",
    // Heartland, Yuan China, Chagatai Central Asia, the Ilkhanate and the Golden Horde.
    cores: ["MNG", "CHN", "KAZ", "UZB", "IRN", "UKR"],
    requires: null,
    flagNote: "No flag in the modern sense; a white tug (horse-tail standard) on the Eternal Blue Sky.",
  },
  {
    id: "qing-empire",
    name: "Qing Empire",
    cores: ["CHN", "MNG", "TWN"],
    requires: null,
    flagNote: "The Yellow Dragon Flag (1889–1912), simplified: a blue dragon chasing the red pearl.",
  },
  {
    id: "mughal-empire",
    name: "Mughal Empire",
    cores: ["IND", "PAK", "BGD", "AFG"],
    requires: null,
    flagNote: "The imperial alam is not reliably recorded; a gold sun on green after period depictions.",
  },
  {
    id: "persian-empire",
    name: "Persian Empire",
    // The Achaemenid realm: Persia, Mesopotamia, Anatolia, Egypt, Bactria and the Indus.
    cores: ["IRN", "IRQ", "TUR", "EGY", "AFG", "PAK"],
    requires: null,
    flagNote: "After the Achaemenid royal standard Xenophon describes: a gold falcon with spread wings, here on royal purple.",
  },
  {
    id: "mali-empire",
    name: "Mali Empire",
    cores: ["MLI", "SEN", "GMB", "GIN", "MRT"],
    requires: null,
    flagNote: "No flag survives; a gold orb on laterite red, after Mansa Musa in the Catalan Atlas (1375).",
  },
  {
    id: "inca-empire",
    name: "Inca Empire",
    cores: ["PER", "BOL", "ECU", "CHL"],
    requires: null,
    flagNote: "A Sapa Inca-style sun banner: Inti in gold on crimson (the rainbow wiphala is a contested modern attribution).",
  },
];

export const historicById: ReadonlyMap<string, HistoricEmpire> = new Map(HISTORIC_EMPIRES.map((h) => [h.id, h]));

/** Flag-library key for a historical flag: `public/empire-flags/<id>.svg`. */
export function historicFlagKey(historic: HistoricEmpire): string {
  return `empire/${historic.id}`;
}

/** The historical empire an empire currently presents as (the last it formed), if any. */
export function identityOf(empire: Empire): HistoricEmpire | null {
  const id = empire.formed[empire.formed.length - 1];
  return id === undefined ? null : (historicById.get(id) ?? null);
}

/** The flag an empire flies: its historical flag once formed, otherwise its founding country's. */
export function flagKeyOf(state: GameState, empire: number): string | null {
  const e = state.empires[empire];
  const identity = e ? identityOf(e) : null;
  return identity ? historicFlagKey(identity) : (state.world.territories[empire]?.flag ?? null);
}

/** Display name: "Roman Empire" once formed, else "Wales" → "Kingdom of Wales" → "Welsh Empire"… */
export function empireName(state: GameState, empire: number): string {
  const e = state.empires[empire];
  const t = state.world.territories[empire]!;
  if (!e) return t.name;
  const identity = identityOf(e);
  if (identity) return identity.name;
  return empireTitle(t.id, t.name, e.territories.length, e.areaKm2 / state.world.totalAreaKm2);
}

/** Who formed `historic` this game, if anyone. */
export function formedBy(state: GameState, historic: string): number | null {
  for (const e of state.empires) if (e?.formed.includes(historic)) return e.index;
  return null;
}

export interface CoreProgress {
  owned: number;
  total: number;
}

export function coreProgress(state: GameState, empire: number, historic: HistoricEmpire): CoreProgress {
  let owned = 0;
  for (const id of historic.cores) {
    const index = state.world.byId.get(id);
    if (index !== undefined && state.owner[index] === empire) owned += 1;
  }
  return { owned, total: historic.cores.length };
}

/** Can `empire` proclaim `historic` right now? */
export function canForm(state: GameState, empire: number, historic: HistoricEmpire): boolean {
  const e = state.empires[empire];
  if (!e?.alive || empire === NEUTRAL || state.status.kind !== "playing") return false;
  if (formedBy(state, historic.id) !== null) return false;
  if (historic.requires !== null && !e.formed.includes(historic.requires)) return false;
  const { owned, total } = coreProgress(state, empire, historic);
  return owned === total;
}

export function formableEmpires(state: GameState, empire: number): HistoricEmpire[] {
  return HISTORIC_EMPIRES.filter((h) => canForm(state, empire, h));
}

/** Proclaim a historical empire. Returns whether it happened. */
export function formEmpire(state: GameState, empire: number, historicId: string): boolean {
  const historic = historicById.get(historicId);
  const e = state.empires[empire];
  if (!historic || !e || !canForm(state, empire, historic)) return false;
  e.formed.push(historic.id);
  refreshEmpire(state, e);
  state.events.push({ type: "formed", empire, historic: historic.id });
  return true;
}
