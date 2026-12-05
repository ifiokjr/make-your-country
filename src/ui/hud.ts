import { UNIT_COST, type Strength, STRENGTHS } from "../game/balance.ts";
import { empireName, flagKeyOf } from "../game/empires.ts";
import { NEUTRAL, batchOf, buyBlock, defenseOf, incomeMultiplier, landShare, planAttack, powerEnRoute, reachOf, type GameState } from "../game/game.ts";
import { UNIT_KINDS, UNIT_NAMES, canJoin, describeUnits, formatCount, hasGroundForces, type AttackMode, type UnitKind } from "../game/units.ts";
import { flagUrl } from "../render/flags.ts";
import { unitIconSvg } from "../render/unit-icons.ts";
import { byId, show } from "./dom.ts";

const MAX_TICKER = 3;

/** Shop button labels: "Warship" reads better than "ship" on a price tag. */
const SHOP_NAMES: Record<UnitKind, string> = { infantry: "Infantry", tank: "Tank", ship: "Warship", jet: "Jet" };
const MODE_NAMES: Record<AttackMode, string> = { land: "Land", sea: "Sea", air: "Air" };
const MODE_REASONS: Record<AttackMode, string> = {
  land: "Over your land border",
  sea: "Across the sea from your coast",
  air: "Within jet range",
};

export function citiesLabel(count: number): string {
  return `${count} ${count === 1 ? "city" : "cities"}`;
}

/** "12,000": prices are exact, so they keep every digit. */
export function formatGold(value: number): string {
  return Math.floor(value).toLocaleString("en-US");
}

export function formatShare(share: number): string {
  if (share > 0 && share < 0.001) return "<0.1%";
  return share < 0.1 ? `${(share * 100).toFixed(1)}%` : `${Math.round(share * 100)}%`;
}

/** Multipliers: whole numbers stay whole ("×2"), fractions get decimals ("×1.25"). */
function formatMultiplier(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

export function titleOf(state: GameState, empire: number): string {
  return empireName(state, empire);
}

/** Title usable mid-sentence: "Germany", "the Kingdom of Wales", "the Welsh Empire". */
export function titleInSentence(state: GameState, empire: number): string {
  const e = state.empires[empire];
  return e && e.territories.length >= 2 ? `the ${titleOf(state, empire)}` : titleOf(state, empire);
}

interface ShopButton {
  button: HTMLButtonElement;
  count: HTMLSpanElement;
}

/** Heads-up display: emblem, gold, army, event ticker, the shop and the target/attack panel. */
export class Hud {
  private readonly flag = byId("hud-flag", HTMLImageElement);
  private readonly title = byId("hud-title", HTMLElement);
  private readonly sub = byId("hud-sub", HTMLSpanElement);
  private readonly progress = byId("hud-progress", HTMLDivElement);
  private readonly goldPill = byId("hud-gold-pill", HTMLElement);
  private readonly gold = byId("hud-gold", HTMLElement);
  private readonly goldRate = byId("hud-gold-rate", HTMLSpanElement);
  private readonly armyCounts = new Map<UnitKind, HTMLElement>();
  private readonly shopButtons = new Map<UnitKind, ShopButton>();
  private readonly shopToggle = byId("shop-toggle", HTMLButtonElement);
  private readonly controls = byId("controls", HTMLElement);
  private readonly ticker = byId("ticker", HTMLOListElement);
  private readonly empty = byId("target-empty", HTMLDivElement);
  private readonly target = byId("target", HTMLDivElement);
  private readonly targetFlag = byId("target-flag", HTMLImageElement);
  private readonly targetName = byId("target-name", HTMLElement);
  private readonly targetOwner = byId("target-owner", HTMLSpanElement);
  private readonly targetReach = byId("target-reach", HTMLSpanElement);
  private readonly targetDefense = byId("target-defense", HTMLElement);
  private readonly targetCities = byId("target-cities", HTMLElement);
  private readonly attack = byId("attack", HTMLButtonElement);
  private readonly attackLabel = byId("attack-label", HTMLSpanElement);
  private readonly attackDetail = byId("attack-detail", HTMLSpanElement);
  private readonly strengthButtons = [...byId("strength", HTMLDivElement).querySelectorAll<HTMLButtonElement>("button")];
  private lastTitle = "";
  private lastTargetFlag: string | null | undefined = undefined;
  private lastReach = "";

  strength: Strength = 0.5;
  /** The unit Y (on a controller) buys. */
  selectedUnit: UnitKind = "infantry";

  constructor(onStrength: (strength: Strength) => void, bindBuy: (button: HTMLButtonElement, kind: UnitKind) => void) {
    this.strengthButtons.forEach((button, i) => {
      button.addEventListener("click", () => onStrength(STRENGTHS[i] ?? 0.5));
    });
    this.buildShop(bindBuy);
    this.buildArmy();
    this.shopToggle.addEventListener("click", () => this.setShopOpen(!this.controls.classList.contains("is-shop-open")));
    this.selectUnit(this.selectedUnit);
  }

  private buildShop(bindBuy: (button: HTMLButtonElement, kind: UnitKind) => void): void {
    const shop = byId("shop", HTMLDivElement);
    UNIT_KINDS.forEach((kind, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "unit";
      button.dataset.unit = kind;
      const glyph = document.createElement("span");
      glyph.className = "glyph glyph--y glyph--corner";
      glyph.setAttribute("aria-hidden", "true");
      glyph.textContent = "Y";
      const name = document.createElement("span");
      name.className = "unit__name";
      name.textContent = SHOP_NAMES[kind];
      const price = document.createElement("span");
      price.className = "unit__price";
      price.textContent = formatGold(UNIT_COST[kind]);
      const count = document.createElement("span");
      count.className = "unit__count";
      count.setAttribute("aria-hidden", "true");
      const key = document.createElement("kbd");
      key.className = "unit__key";
      key.setAttribute("aria-hidden", "true");
      key.textContent = String(i + 1);
      button.append(glyph, unitIconSvg(kind), name, price, count, key);
      shop.append(button);
      bindBuy(button, kind);
      this.shopButtons.set(kind, { button, count });
    });
  }

  private buildArmy(): void {
    const army = byId("hud-army", HTMLElement);
    for (const kind of UNIT_KINDS) {
      const item = document.createElement("span");
      item.className = "army__item";
      item.dataset.unit = kind;
      const count = document.createElement("strong");
      count.textContent = "0";
      item.append(unitIconSvg(kind), count);
      army.append(item);
      this.armyCounts.set(kind, count);
    }
  }

  setStrength(strength: Strength): void {
    this.strength = strength;
    this.strengthButtons.forEach((button) => button.setAttribute("aria-checked", String(Number(button.dataset.strength) === strength)));
  }

  selectUnit(kind: UnitKind): void {
    this.selectedUnit = kind;
    for (const [k, { button }] of this.shopButtons) button.classList.toggle("is-selected", k === kind);
  }

  /** Short landscape keeps the shop in a drawer; elsewhere it is always open. */
  setShopOpen(open: boolean): void {
    this.controls.classList.toggle("is-shop-open", open);
    this.shopToggle.setAttribute("aria-expanded", String(open));
  }

  reset(state: GameState): void {
    const player = state.player;
    if (player === null) return;
    this.flag.src = flagUrl(flagKeyOf(state, player) ?? "");
    this.lastTitle = "";
    this.ticker.replaceChildren();
    this.lastTargetFlag = undefined;
    this.lastReach = "";
    this.setShopOpen(false);
  }

  update(state: GameState, selected: number | null): void {
    const player = state.player;
    if (player === null) return;
    const empire = state.empires[player]!;
    const share = landShare(state, player);
    const title = titleOf(state, player);
    if (title !== this.lastTitle) {
      if (this.lastTitle) {
        this.title.classList.remove("is-promoted");
        void this.title.offsetWidth;
        this.title.classList.add("is-promoted");
      }
      this.title.textContent = title;
      this.lastTitle = title;
      // A proclaimed historical empire flies its own flag.
      const flag = flagUrl(flagKeyOf(state, player) ?? "");
      if (!this.flag.src.endsWith(flag)) this.flag.src = flag;
    }
    const lands = empire.territories.length;
    const multiplier = incomeMultiplier(empire);
    const bonus = multiplier > 1 ? ` · ×${formatMultiplier(multiplier)}` : "";
    this.sub.textContent = `${citiesLabel(empire.cities)}${bonus} · ${lands} ${lands === 1 ? "land" : "lands"} · ${formatShare(share)} of the world`;
    // The goal is every country on Earth.
    this.progress.style.width = `${Math.min(100, (empire.countries / state.world.playableCount) * 100)}%`;

    const full = empire.gold >= empire.goldCap - 0.5;
    this.gold.textContent = formatCount(empire.gold);
    this.goldRate.textContent = full ? "full" : `+${formatCount(empire.income)}/s`;
    this.goldPill.classList.toggle("is-full", full);
    this.goldPill.title = `Gold: ${formatGold(empire.gold)}. Each city earns ${formatGold(empire.income / Math.max(1, empire.cities))} a second.`;
    for (const kind of UNIT_KINDS) {
      const count = formatCount(empire.army[kind]);
      this.armyCounts.get(kind)!.textContent = count;
      const shop = this.shopButtons.get(kind)!;
      shop.count.textContent = `×${count}`;
      const block = buyBlock(state, empire, kind);
      shop.button.disabled = block !== null;
      const batch = batchOf(kind);
      const what = batch === 1 ? `a ${UNIT_NAMES[kind].one}` : `${batch} ${UNIT_NAMES[kind].many}`;
      const why = block === "full" ? " (your army is full)" : block === "broke" ? " (not enough gold)" : "";
      shop.button.setAttribute("aria-label", `Buy ${what} for ${formatGold(UNIT_COST[kind] * batch)} gold${why}. You have ${count}.`);
      shop.button.title = `${SHOP_NAMES[kind]}: ${formatGold(UNIT_COST[kind])} gold${batch > 1 ? ` each, ${batch} per tap` : ""}${why}`;
    }
    this.updateTarget(state, selected);
  }

  private updateTarget(state: GameState, selected: number | null): void {
    const player = state.player!;
    show(this.empty, selected === null);
    show(this.target, selected !== null);
    if (selected === null) {
      this.setAttack(true, false, "Attack", "");
      return;
    }
    const territory = state.world.territories[selected]!;
    const owner = state.owner[selected]!;
    const ownerFlag = owner === NEUTRAL ? null : flagKeyOf(state, owner);
    if (ownerFlag !== this.lastTargetFlag) {
      this.lastTargetFlag = ownerFlag;
      show(this.targetFlag, ownerFlag !== null);
      if (ownerFlag) this.targetFlag.src = flagUrl(ownerFlag);
    }
    this.targetName.textContent = territory.name;
    this.targetCities.textContent = String(territory.cities.length);
    const mine = owner === player;
    this.targetOwner.textContent = mine ? "Your land" : owner === NEUTRAL ? "Unclaimed land" : owner === selected && state.empires[owner]!.territories.length === 1 ? "Independent" : `Held by ${titleInSentence(state, owner)}`;
    const defense = defenseOf(state, selected);
    this.targetDefense.textContent = formatCount(Math.ceil(defense));
    this.renderReach(mine ? null : reachOf(state, player, selected));

    if (mine || state.status.kind !== "playing") return this.setAttack(true, false, mine ? "Yours" : "Attack", "");
    const pct = `${Math.round(this.strength * 100)}%`;
    const plan = planAttack(state, player, selected, this.strength);
    if ("problem" in plan) {
      const label =
        plan.problem === "out-of-reach" ? "Out of reach" : plan.problem === "missing-ship" ? "No warship" : plan.problem === "missing-jet" ? "No jet" : "No units";
      const detail =
        plan.problem === "missing-ship" ? "Buy one to sail" : plan.problem === "missing-jet" ? "Buy one to fly" : plan.problem === "empty" ? `${pct} sends nobody` : "";
      return this.setAttack(true, false, label, detail);
    }
    const strong = plan.power + powerEnRoute(state, player, selected) > defense;
    const raid = hasGroundForces(plan.order) ? "" : " · raid only";
    this.setAttack(false, strong, "Attack", `${pct}: ${describeUnits(plan.order)}${raid}`);
    this.attack.title = raid ? "No infantry or tanks: a win shatters the garrison but can't take the land" : "";
  }

  /** The target card's "how you get there" chip: mode plus the unit types that can join. */
  private renderReach(mode: AttackMode | null): void {
    const key = mode ?? "";
    if (key === this.lastReach) return;
    this.lastReach = key;
    show(this.targetReach, mode !== null);
    if (mode === null) return;
    this.targetReach.dataset.mode = mode;
    this.targetReach.title = `${MODE_REASONS[mode]}. Can join: ${UNIT_KINDS.filter((k) => canJoin(k, mode))
      .map((k) => UNIT_NAMES[k].many)
      .join(", ")}${mode === "air" ? " (infantry as paratroopers)" : ""}.`;
    const label = document.createElement("span");
    label.textContent = MODE_NAMES[mode];
    this.targetReach.replaceChildren(label, ...UNIT_KINDS.filter((k) => canJoin(k, mode)).map((k) => unitIconSvg(k, "unit-icon unit-icon--mini")));
  }

  private setAttack(disabled: boolean, strong: boolean, label: string, detail: string): void {
    this.attack.disabled = disabled;
    this.attack.classList.toggle("is-strong", strong && !disabled);
    this.attackLabel.textContent = label;
    this.attackDetail.textContent = detail;
    show(this.attackDetail, detail !== "");
  }

  boughtAnimation(kind: UnitKind): void {
    const button = this.shopButtons.get(kind)?.button;
    if (!button) return;
    button.classList.remove("is-fired");
    void button.offsetWidth;
    button.classList.add("is-fired");
  }

  firedAnimation(): void {
    this.attack.classList.remove("is-fired");
    void this.attack.offsetWidth;
    this.attack.classList.add("is-fired");
  }

  announce(text: string, tone: "good" | "bad" | "neutral"): void {
    const item = document.createElement("li");
    item.textContent = text;
    if (tone !== "neutral") item.className = tone;
    this.ticker.prepend(item);
    while (this.ticker.children.length > MAX_TICKER) this.ticker.lastElementChild?.remove();
    window.setTimeout(() => item.remove(), 4300);
  }
}
