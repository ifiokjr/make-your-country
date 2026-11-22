import { RECRUIT_COST, RECRUIT_TROOPS, STRENGTHS, type Strength } from "../game/balance.ts";
import { empireName, flagKeyOf } from "../game/empires.ts";
import { NEUTRAL, canReach, defenseOf, incomeMultiplier, landShare, recruitBlock, troopsEnRoute, type GameState } from "../game/game.ts";
import { flagUrl } from "../render/flags.ts";
import { byId, show } from "./dom.ts";

const MAX_TICKER = 3;

export function formatTroops(value: number): string {
  if (value >= 10_000) return `${(value / 1000).toFixed(0)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(Math.floor(value));
}

export function citiesLabel(count: number): string {
  return `${count} ${count === 1 ? "city" : "cities"}`;
}

/** Income per second: whole numbers stay whole ("+12"), fractions get one decimal ("+12.5"). */
function formatRate(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function formatShare(share: number): string {
  if (share > 0 && share < 0.001) return "<0.1%";
  return share < 0.1 ? `${(share * 100).toFixed(1)}%` : `${Math.round(share * 100)}%`;
}

export function titleOf(state: GameState, empire: number): string {
  return empireName(state, empire);
}

/** Title usable mid-sentence: "Germany", "the Kingdom of Wales", "the Welsh Empire". */
export function titleInSentence(state: GameState, empire: number): string {
  const e = state.empires[empire];
  return e && e.territories.length >= 2 ? `the ${titleOf(state, empire)}` : titleOf(state, empire);
}

/** Heads-up display: player emblem, troops, event ticker and the target/attack panel. */
export class Hud {
  private readonly flag = byId("hud-flag", HTMLImageElement);
  private readonly title = byId("hud-title", HTMLElement);
  private readonly sub = byId("hud-sub", HTMLSpanElement);
  private readonly progress = byId("hud-progress", HTMLDivElement);
  private readonly troops = byId("hud-troops", HTMLElement);
  private readonly troopCap = byId("hud-troop-cap", HTMLSpanElement);
  private readonly moneyPill = byId("hud-money", HTMLElement).closest<HTMLElement>(".hud__money")!;
  private readonly money = byId("hud-money", HTMLElement);
  private readonly moneyRate = byId("hud-money-rate", HTMLSpanElement);
  private readonly recruit = byId("recruit", HTMLButtonElement);
  private readonly recruitLabel = byId("recruit-label", HTMLSpanElement);
  private readonly ticker = byId("ticker", HTMLOListElement);
  private readonly empty = byId("target-empty", HTMLDivElement);
  private readonly target = byId("target", HTMLDivElement);
  private readonly targetFlag = byId("target-flag", HTMLImageElement);
  private readonly targetName = byId("target-name", HTMLElement);
  private readonly targetOwner = byId("target-owner", HTMLSpanElement);
  private readonly targetDefense = byId("target-defense", HTMLElement);
  private readonly targetCities = byId("target-cities", HTMLElement);
  private readonly attack = byId("attack", HTMLButtonElement);
  private readonly attackLabel = byId("attack-label", HTMLSpanElement);
  private readonly strengthButtons = [...byId("strength", HTMLDivElement).querySelectorAll<HTMLButtonElement>("button")];
  private lastTitle = "";
  private lastTargetFlag: string | null | undefined = undefined;

  strength: Strength = 0.5;

  constructor(onStrength: (strength: Strength) => void) {
    byId("recruit-cost", HTMLSpanElement).textContent = String(RECRUIT_COST);
    this.strengthButtons.forEach((button, i) => {
      button.addEventListener("click", () => onStrength(STRENGTHS[i] ?? 0.5));
    });
  }

  setStrength(strength: Strength): void {
    this.strength = strength;
    this.strengthButtons.forEach((button) => button.setAttribute("aria-checked", String(Number(button.dataset.strength) === strength)));
  }

  reset(state: GameState): void {
    const player = state.player;
    if (player === null) return;
    this.flag.src = flagUrl(flagKeyOf(state, player) ?? "");
    this.lastTitle = "";
    this.ticker.replaceChildren();
    this.lastTargetFlag = undefined;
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
    const multiplier = empire.cities * incomeMultiplier(empire);
    this.sub.textContent = `${citiesLabel(empire.cities)} · ×${formatRate(multiplier)} · ${lands} ${lands === 1 ? "land" : "lands"} · ${formatShare(share)} of the world`;
    // The goal is every country on Earth.
    this.progress.style.width = `${Math.min(100, (empire.countries / state.world.playableCount) * 100)}%`;
    this.troops.textContent = formatTroops(empire.troops);
    this.troopCap.textContent = `of ${formatTroops(empire.troopCap)}`;
    this.money.textContent = formatTroops(empire.money);
    this.moneyRate.textContent = empire.money >= empire.moneyCap - 0.5 ? "full" : `+${formatRate(empire.income)}/s`;
    this.moneyPill.classList.toggle("is-full", empire.money >= empire.moneyCap - 0.5);
    const block = recruitBlock(state, empire);
    this.recruit.disabled = block !== null;
    this.recruitLabel.textContent = block === "full" ? "Full" : `+${RECRUIT_TROOPS}`;
    this.recruit.setAttribute(
      "aria-label",
      block === "full" ? "Recruit: your army is full" : `Recruit ${RECRUIT_TROOPS} troops for ${RECRUIT_COST} coins${block === "broke" ? " (not enough money)" : ""}`,
    );
    this.updateTarget(state, selected);
  }

  private updateTarget(state: GameState, selected: number | null): void {
    const player = state.player!;
    show(this.empty, selected === null);
    show(this.target, selected !== null);
    if (selected === null) {
      this.attack.disabled = true;
      this.attack.classList.remove("is-strong");
      this.attackLabel.textContent = "Attack";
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
    const enRoute = troopsEnRoute(state, player, selected);
    this.targetDefense.textContent = formatTroops(Math.ceil(defense));

    const send = Math.floor(state.empires[player]!.troops * this.strength);
    const reachable = canReach(state, player, selected);
    this.attack.disabled = mine || !reachable || send < 1 || state.status.kind !== "playing";
    this.attack.classList.toggle("is-strong", !this.attack.disabled && send + enRoute > defense);
    this.attackLabel.textContent = mine ? "Yours" : !reachable ? "Out of reach" : send < 1 ? "No troops" : `Send ${formatTroops(send)}`;
  }

  recruitedAnimation(): void {
    this.recruit.classList.remove("is-fired");
    void this.recruit.offsetWidth;
    this.recruit.classList.add("is-fired");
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
