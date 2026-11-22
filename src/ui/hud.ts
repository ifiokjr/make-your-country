import { STRENGTHS, WIN_LAND_SHARE, type Strength } from "../game/balance.ts";
import { NEUTRAL, canReach, defenseOf, landShare, troopsEnRoute, type GameState } from "../game/game.ts";
import { empireTitle } from "../game/titles.ts";
import { flagUrl } from "../render/flags.ts";
import { byId, show } from "./dom.ts";

const MAX_TICKER = 3;

export function formatTroops(value: number): string {
  if (value >= 10_000) return `${(value / 1000).toFixed(0)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(Math.floor(value));
}

export function formatShare(share: number): string {
  if (share > 0 && share < 0.001) return "<0.1%";
  return share < 0.1 ? `${(share * 100).toFixed(1)}%` : `${Math.round(share * 100)}%`;
}

export function titleOf(state: GameState, empire: number): string {
  const e = state.empires[empire];
  const t = state.world.territories[empire]!;
  return e ? empireTitle(t.id, t.name, e.territories.length, landShare(state, empire)) : t.name;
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
  private readonly income = byId("hud-income", HTMLSpanElement);
  private readonly ticker = byId("ticker", HTMLOListElement);
  private readonly empty = byId("target-empty", HTMLDivElement);
  private readonly target = byId("target", HTMLDivElement);
  private readonly targetFlag = byId("target-flag", HTMLImageElement);
  private readonly targetName = byId("target-name", HTMLElement);
  private readonly targetOwner = byId("target-owner", HTMLSpanElement);
  private readonly targetDefense = byId("target-defense", HTMLElement);
  private readonly attack = byId("attack", HTMLButtonElement);
  private readonly attackLabel = byId("attack-label", HTMLSpanElement);
  private readonly strengthButtons = [...byId("strength", HTMLDivElement).querySelectorAll<HTMLButtonElement>("button")];
  private lastTitle = "";
  private lastTargetOwner: number | null = null;

  strength: Strength = 0.5;

  constructor(onStrength: (strength: Strength) => void) {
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
    this.flag.src = flagUrl(state.world.territories[player]!.flag ?? "");
    this.lastTitle = "";
    this.ticker.replaceChildren();
    this.lastTargetOwner = null;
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
    }
    const lands = empire.territories.length;
    this.sub.textContent = `${lands} ${lands === 1 ? "land" : "lands"} · ${formatShare(share)} of the world · goal ${formatShare(WIN_LAND_SHARE)}`;
    this.progress.style.width = `${Math.min(100, (share / WIN_LAND_SHARE) * 100)}%`;
    this.troops.textContent = formatTroops(empire.troops);
    this.income.textContent = `+${empire.income.toFixed(1)}/s`;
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
    if (owner !== this.lastTargetOwner) {
      this.lastTargetOwner = owner;
      const ownerFlag = owner === NEUTRAL ? null : state.world.territories[owner]!.flag;
      show(this.targetFlag, ownerFlag !== null);
      if (ownerFlag) this.targetFlag.src = flagUrl(ownerFlag);
    }
    this.targetName.textContent = territory.name;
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
