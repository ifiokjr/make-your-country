import { CONTINENTS, type Territory, type World } from "../game/world.ts";
import { flagUrl } from "../render/flags.ts";
import { byId, normalize, show } from "./dom.ts";

type ContinentFilter = (typeof CONTINENTS)[number] | "All";

/** How hard a start is, from the country's size score. */
export function startTier(territory: Territory): { label: string; className: string } {
  if (territory.weight < 3.2) return { label: "Underdog", className: "tier--underdog" };
  if (territory.weight < 8) return { label: "Contender", className: "tier--contender" };
  return { label: "Powerhouse", className: "tier--powerhouse" };
}

/** The country-picker grid: search, continent filter, and a sticky "Rise" bar. */
export class Picker {
  private readonly grid = byId("grid", HTMLDivElement);
  private readonly search = byId("search", HTMLInputElement);
  private readonly chips = byId("continents", HTMLDivElement);
  private readonly count = byId("picker-count", HTMLSpanElement);
  private readonly footer = byId("picker-footer", HTMLElement);
  private readonly chosenFlag = byId("chosen-flag", HTMLImageElement);
  private readonly chosenName = byId("chosen-name", HTMLElement);
  private readonly chosenMeta = byId("chosen-meta", HTMLSpanElement);
  private readonly start = byId("start", HTMLButtonElement);
  private readonly empty = document.createElement("p");
  private readonly cards = new Map<number, HTMLButtonElement>();
  private continent: ContinentFilter = "All";
  private selected: number | null = null;

  constructor(
    private readonly world: World,
    private readonly onSelect: (index: number) => void,
    private readonly onStart: (index: number) => void,
  ) {
    this.empty.className = "grid__empty";
    this.empty.textContent = "No country by that name. Yet.";
    this.buildChips();
    this.buildCards();
    this.search.addEventListener("input", () => this.filter());
    this.start.addEventListener("click", () => {
      if (this.selected !== null) this.onStart(this.selected);
    });
    this.filter();
  }

  open(): void {
    show(this.footer, this.selected !== null);
    if (this.selected !== null) this.cards.get(this.selected)?.scrollIntoView({ block: "nearest" });
  }

  focusSearch(): void {
    // Avoid popping the keyboard on touch devices; desktop users can type straight away.
    if (matchMedia("(pointer: fine)").matches) this.search.focus({ preventScroll: true });
  }

  /** Controller LB/RB: switch to the previous or next continent filter. */
  cycleContinent(step: 1 | -1): void {
    const chips = [...this.chips.querySelectorAll<HTMLButtonElement>("button")];
    const current = chips.findIndex((c) => c.getAttribute("aria-selected") === "true");
    chips[(current + step + chips.length) % chips.length]?.click();
  }

  private buildChips(): void {
    for (const continent of ["All", ...CONTINENTS] as const) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.setAttribute("role", "tab");
      chip.textContent = continent;
      chip.setAttribute("aria-selected", String(continent === this.continent));
      chip.addEventListener("click", () => {
        this.continent = continent;
        for (const c of this.chips.children) c.setAttribute("aria-selected", String(c === chip));
        this.filter();
      });
      this.chips.append(chip);
    }
  }

  private buildCards(): void {
    const playable = this.world.territories.filter((t) => t.playable).sort((a, b) => a.name.localeCompare(b.name));
    playable.forEach((territory, i) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "card-country";
      card.setAttribute("role", "option");
      card.setAttribute("aria-selected", "false");
      card.style.setProperty("--i", String(Math.min(i, 40)));
      card.dataset.search = normalize(`${territory.name} ${territory.id}`);
      card.dataset.continent = territory.continent;

      const flag = document.createElement("img");
      flag.className = "flag";
      flag.loading = "lazy";
      flag.decoding = "async";
      flag.alt = `Flag of ${territory.name}`;
      flag.src = flagUrl(territory.flag ?? "");
      flag.width = 160;
      flag.height = 120;

      const name = document.createElement("span");
      name.className = "card-country__name";
      name.textContent = territory.name;

      const meta = document.createElement("span");
      meta.className = "card-country__meta";
      const continent = document.createElement("span");
      continent.textContent = territory.continent;
      const tier = startTier(territory);
      const tierLabel = document.createElement("span");
      tierLabel.className = `tier ${tier.className}`;
      tierLabel.textContent = tier.label;
      meta.append(continent, tierLabel);

      card.append(flag, name, meta);
      card.addEventListener("click", () => this.select(territory.index));
      card.addEventListener("dblclick", () => this.onStart(territory.index));
      this.cards.set(territory.index, card);
      this.grid.append(card);
    });
  }

  private filter(): void {
    const query = normalize(this.search.value.trim());
    let visible = 0;
    for (const card of this.cards.values()) {
      const match = (this.continent === "All" || card.dataset.continent === this.continent) && (!query || (card.dataset.search ?? "").includes(query));
      card.hidden = !match;
      if (match) visible++;
    }
    this.count.textContent = visible === this.cards.size ? `${visible} countries` : `${visible} of ${this.cards.size}`;
    if (visible === 0) this.grid.append(this.empty);
    else this.empty.remove();
  }

  private select(index: number): void {
    if (this.selected !== null) this.cards.get(this.selected)?.setAttribute("aria-selected", "false");
    this.selected = index;
    this.cards.get(index)?.setAttribute("aria-selected", "true");
    const territory = this.world.territories[index]!;
    this.chosenFlag.src = flagUrl(territory.flag ?? "");
    this.chosenFlag.alt = `Flag of ${territory.name}`;
    this.chosenName.textContent = territory.name;
    const tier = startTier(territory);
    this.chosenMeta.textContent = `${territory.continent} · ${tier.label} start`;
    // The name repeats what the bar already says, so it is dropped when space is tight.
    // One inline span so the button's flex gap cannot split "Rise" from ", Wales".
    const label = document.createElement("span");
    label.append("Rise");
    if (territory.name.length <= 16) {
      const named = document.createElement("span");
      named.className = "start__name";
      named.textContent = `, ${territory.name}`;
      label.append(named);
    }
    this.start.replaceChildren(label);
    show(this.footer, true);
    this.onSelect(index);
  }
}
