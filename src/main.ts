import "@fontsource-variable/fraunces";
import "@fontsource-variable/fraunces/wght-italic.css";
import "@fontsource-variable/bricolage-grotesque";
import "./style.css";

import { Sound, type Cue } from "./audio/sound.ts";
import territoriesFile from "./data/territories.json";
import topologyUrl from "./data/world.topo.json?url";
import { thinkAi } from "./game/ai.ts";
import { FORMED_INCOME_BONUS } from "./game/balance.ts";
import { HISTORIC_EMPIRES, coreProgress, empireName, flagKeyOf, formEmpire, formableEmpires, formedBy, historicById, historicFlagKey, type HistoricEmpire } from "./game/empires.ts";
import { NEUTRAL, buyUnit, createGame, landShare, reachableTargets, sendArmy, tick, type GameEvent, type GameState, type Routing } from "./game/game.ts";
import { parseSave, restoreGame, serializeGame } from "./game/save.ts";
import { cycleByDistance, cycleStrength, cycleUnit, pickBoxInDirection, pickInDirection, stepStrength, type Candidate, type PadFrame, type Vector } from "./input/gamepad.ts";
import { GamepadInput } from "./input/gamepad-controller.ts";
import { UNIT_KINDS, formatCount, leadUnit, type UnitKind } from "./game/units.ts";
import { createWorld, type TerritoriesFile, type World } from "./game/world.ts";
import { createMapModel, createRouting, isTopology, type Bounds, type MapModel } from "./map/model.ts";
import { Camera } from "./render/camera.ts";
import { FlagLibrary, flagUrl } from "./render/flags.ts";
import { FINALE_SECONDS, MapRenderer, type Finale } from "./render/renderer.ts";
import { Coach } from "./ui/coach.ts";
import { byId, show } from "./ui/dom.ts";
import { bindHoldRepeat } from "./ui/hold.ts";
import { Hud, citiesLabel, formatShare, titleInSentence, titleOf } from "./ui/hud.ts";
import { MapInput } from "./ui/input.ts";
import { Picker } from "./ui/picker.ts";
import { StorageKeys, readStored, removeStored, writeStored } from "./ui/storage.ts";

type Screen = "home" | "picker" | "playing" | "paused" | "ended";

/** Simulation step; the sim runs in fixed slices for stable AI timing. */
const SIM_STEP = 1 / 20;
/** The title-screen world plays itself a little faster than real games. */
const ATTRACT_SPEED = 2.2;
/** Seconds of AI play simulated before the title screen appears. */
const ATTRACT_HEAD_START = 150;
/** Autosave cadence while a game is running. */
const AUTOSAVE_SECONDS = 5;
/** Pause between the last battle and the end screen when there is no finale to watch. */
const END_DELAY_SECONDS = 1.4;
/** Left-stick pan speed in screen pixels per second (so it feels the same at every zoom). */
const PAD_PAN_SPEED = 720;
/** Trigger zoom rate: log-zoom units per second at full travel. */
const PAD_ZOOM_RATE = 2.4;

const BUY_CUES: Record<UnitKind, Cue> = { infantry: "buy-infantry", tank: "buy-tank", ship: "buy-ship", jet: "buy-jet" };
const LAUNCH_CUES: Record<UnitKind, Cue> = { infantry: "launch-infantry", tank: "launch-tank", ship: "launch-ship", jet: "launch-jet" };

function expand(bounds: Bounds, factor: number, minSpan: number): Bounds {
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const hw = Math.max((bounds.maxX - bounds.minX) * factor, minSpan) / 2;
  const hh = Math.max((bounds.maxY - bounds.minY) * factor, minSpan * 0.6) / 2;
  return { minX: cx - hw, minY: cy - hh, maxX: cx + hw, maxY: cy + hh };
}

class App {
  private readonly canvas = byId("map", HTMLCanvasElement);
  private readonly camera: Camera;
  private readonly renderer: MapRenderer;
  private readonly input: MapInput;
  private readonly hud: Hud;
  private readonly routing: Routing;
  private readonly sound = new Sound();
  private readonly coach = new Coach();
  private readonly picker: Picker;
  private readonly gamepad = new GamepadInput(
    (message) => this.toast(message),
    (usingPad) => this.setInputMode(usingPad),
  );
  private toastTimer = 0;
  private readonly screens = {
    home: byId("home", HTMLElement),
    picker: byId("picker", HTMLElement),
    hud: byId("hud", HTMLElement),
    controls: byId("controls", HTMLElement),
    pause: byId("pause", HTMLElement),
    end: byId("end", HTMLElement),
  };

  private screen: Screen = "home";
  private game: GameState;
  private playerCountry: number | null = null;
  private selected: number | null = null;
  private highlight: number | null = null;
  private reachable: Set<number> | null = null;
  private time = 0;
  private lastFrame = performance.now();
  private simAccumulator = 0;
  private hudClock = 0;
  /** Historical empire the Form button currently offers. */
  private offeredEmpire: string | null = null;
  private proclaimTimer = 0;
  private endTimer: number | null = null;
  private attractDrift = 0;
  private finale: Finale | null = null;
  private saveClock = AUTOSAVE_SECONDS;
  private capturedThisGame = false;

  constructor(
    private readonly world: World,
    private readonly model: MapModel,
  ) {
    this.camera = new Camera(model.landBounds);
    const flags = new FlagLibrary(() => this.renderer.invalidate());
    this.renderer = new MapRenderer(this.canvas, model, world, flags);
    this.routing = createRouting(model);
    this.game = this.newAttractGame();
    this.hud = new Hud(
      (strength) => this.hud.setStrength(strength),
      (button, kind) => bindHoldRepeat(button, () => this.buy(kind)),
    );
    this.input = new MapInput(this.canvas, this.camera, {
      tap: (x, y) => this.tap(x, y),
      attack: () => this.attack(),
      buy: (i) => {
        const kind = UNIT_KINDS[i];
        if (kind) this.buy(kind);
      },
      cycleStrength: () => this.hud.setStrength(cycleStrength(this.hud.strength)),
      form: () => this.formEmpire(),
      fit: () => this.fitWorld(),
      findMe: () => this.findMe(),
      escape: () => this.escape(),
    });
    this.picker = new Picker(
      world,
      (index) => this.preview(index),
      (index) => this.startGame(index),
    );
    this.bindControls();
    this.resize();
    this.camera.flyTo(model.landBounds, { padding: 1.05, immediate: true });
    window.addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) return;
      this.saveGame();
      // A finished game is already winding down to its end card; nothing to pause.
      if (this.screen === "playing" && this.game.status.kind === "playing") this.setScreen("paused");
    });
    window.addEventListener("pagehide", () => this.saveGame());
    void document.fonts.ready.then(() => this.renderer.invalidate());
    this.setScreen("home");
    requestAnimationFrame((t) => this.frame(t));
  }

  /** An all-AI world for the title screen, fast-forwarded so rival empires already exist. */
  private newAttractGame(): GameState {
    const game = createGame({ world: this.world, routing: this.routing, player: null, seed: Math.floor(Math.random() * 2 ** 31) });
    for (let t = 0; t < ATTRACT_HEAD_START; t += SIM_STEP * 4) tick(game, SIM_STEP * 4, thinkAi);
    game.events = [];
    this.renderer.effects.clear();
    this.finale = null;
    return game;
  }

  private bindControls(): void {
    byId("play", HTMLButtonElement).addEventListener("click", () => this.setScreen("picker"));
    byId("picker-back", HTMLButtonElement).addEventListener("click", () => this.setScreen("home"));
    byId("pause-btn", HTMLButtonElement).addEventListener("click", () => this.setScreen("paused"));
    byId("resume", HTMLButtonElement).addEventListener("click", () => this.setScreen("playing"));
    byId("restart", HTMLButtonElement).addEventListener("click", () => this.restart());
    byId("again", HTMLButtonElement).addEventListener("click", () => this.restart());
    byId("new-country", HTMLButtonElement).addEventListener("click", () => this.toPicker());
    byId("end-new", HTMLButtonElement).addEventListener("click", () => this.toPicker());
    byId("quit", HTMLButtonElement).addEventListener("click", () => this.toTitle());
    byId("end-home", HTMLButtonElement).addEventListener("click", () => this.toTitle());
    byId("continue", HTMLButtonElement).addEventListener("click", () => this.continueGame());
    byId("mute-btn", HTMLButtonElement).addEventListener("click", () => this.toggleMute());
    byId("pause-mute", HTMLButtonElement).addEventListener("click", () => this.toggleMute());
    // A soft tick for every menu button; game actions have their own sounds.
    document.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (button && !button.closest("#controls")) this.sound.play("tick");
    });
    this.renderMute();
    byId("attack", HTMLButtonElement).addEventListener("click", () => this.attack());
    byId("form", HTMLButtonElement).addEventListener("click", () => this.formEmpire());
    byId("target-close", HTMLButtonElement).addEventListener("click", () => this.select(null));
    byId("zoom-in", HTMLButtonElement).addEventListener("click", () => this.input.zoomButton(1));
    byId("zoom-out", HTMLButtonElement).addEventListener("click", () => this.input.zoomButton(-1));
    byId("fit", HTMLButtonElement).addEventListener("click", () => this.fitWorld());
    byId("find-me", HTMLButtonElement).addEventListener("click", () => this.findMe());
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-pan]")) {
      const [dx, dy] = (button.dataset.pan ?? "0,0").split(",").map(Number);
      this.input.bindPanButton(button, [dx ?? 0, dy ?? 0]);
    }
  }

  private resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    // Cap the pixel ratio: beyond 2x the extra fill cost buys little on a map.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.resize(width, height, dpr);
    this.camera.setViewport(width, height);
  }

  private setScreen(screen: Screen): void {
    this.screen = screen;
    document.body.dataset.screen = screen;
    const inGame = screen === "playing" || screen === "paused" || screen === "ended";
    show(this.screens.home, screen === "home");
    show(this.screens.picker, screen === "picker");
    show(this.screens.hud, inGame);
    show(this.screens.controls, inGame);
    show(this.screens.pause, screen === "paused");
    show(this.screens.end, screen === "ended");
    this.input.enabled = screen === "playing";
    if (screen !== "picker") this.highlight = null;
    if (screen === "home") {
      this.frameWorldBesideTitle();
      this.refreshContinue();
    }
    if (!inGame) this.coach.hide();
    if (screen === "picker") {
      const panel = this.pickerPanelWidth();
      const land = this.model.landBounds;
      const zoom = Math.min((this.camera.width - panel) / (land.maxX - land.minX), this.camera.height / (land.maxY - land.minY)) * 0.96;
      this.camera.flyToPoint([(land.minX + land.maxX) / 2 - panel / 2 / zoom, (land.minY + land.maxY) / 2], zoom);
      byId("start", HTMLButtonElement).focus({ preventScroll: true });
    }
    if (screen === "paused") {
      this.renderEmpireList();
      byId("resume", HTMLButtonElement).focus({ preventScroll: true });
    }
    this.lastFrame = performance.now();
  }

  /** Keep the title over open ocean: slide the world right on wide screens, down on tall ones. */
  private frameWorldBesideTitle(): void {
    const land = this.model.landBounds;
    const { width, height } = this.camera;
    const zoom = this.camera.fitZoom(land, 0.94);
    const shiftX = width > height * 1.3 ? (width * 0.14) / zoom : 0;
    const shiftY = height > width * 1.2 ? (height * 0.27) / zoom : 0;
    this.camera.flyToPoint([(land.minX + land.maxX) / 2 - shiftX, (land.minY + land.maxY) / 2 - shiftY], zoom);
  }

  private toPicker(): void {
    this.game = this.newAttractGame();
    this.selected = null;
    this.reachable = null;
    this.setScreen("picker");
  }

  /** Width (CSS px) of the picker when it is a side panel, so previews land beside it. */
  private pickerPanelWidth(): number {
    return this.camera.width >= 1000 ? Math.min(640, this.camera.width / 2) : 0;
  }

  private preview(index: number): void {
    this.highlight = index;
    const panel = this.pickerPanelWidth();
    const bounds = expand(this.model.shapes[index]!.coreBounds, 3, 40);
    const visibleWidth = this.camera.width - panel;
    const zoom = Math.min(visibleWidth / (bounds.maxX - bounds.minX), this.camera.height / (bounds.maxY - bounds.minY)) * 0.8;
    const cx = (bounds.minX + bounds.maxX) / 2 - panel / 2 / zoom;
    this.camera.flyToPoint([cx, (bounds.minY + bounds.maxY) / 2], zoom);
  }

  startGame(index: number): void {
    this.beginGame(createGame({ world: this.world, routing: this.routing, player: index, seed: Math.floor(Math.random() * 2 ** 31) }));
    const name = this.world.territories[index]!.name;
    this.hud.announce(`${name} rises. Conquer every country on Earth to win.`, "good");
    this.coach.start();
    this.saveGame();
  }

  /** Resume the autosaved game, if it can still be read. */
  private continueGame(): void {
    const game = this.loadSave();
    if (!game) {
      removeStored(StorageKeys.save);
      this.refreshContinue();
      return;
    }
    this.beginGame(game);
    this.hud.announce(`Welcome back. ${titleOf(game, game.player!)} awaits your orders.`, "good");
  }

  private beginGame(game: GameState): void {
    if (this.endTimer !== null) window.clearTimeout(this.endTimer);
    this.endTimer = null;
    this.finale = null;
    this.game = game;
    this.playerCountry = game.player;
    this.capturedThisGame = false;
    this.saveClock = AUTOSAVE_SECONDS;
    this.renderer.effects.clear();
    this.selected = null;
    this.refreshReachable();
    this.hud.reset(game);
    this.hud.setStrength(0.5);
    this.setScreen("playing");
    this.findMe(3.2);
  }

  private toTitle(): void {
    this.saveGame();
    this.game = this.newAttractGame();
    this.setScreen("home");
  }

  private loadSave(): GameState | null {
    const raw = readStored(StorageKeys.save);
    if (raw === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const data = parseSave(parsed, this.world);
    return data ? restoreGame(data, this.world, this.routing) : null;
  }

  private saveGame(): void {
    if (this.game.player === null || this.screen === "ended") return;
    const data = serializeGame(this.game, Date.now());
    if (data) writeStored(StorageKeys.save, JSON.stringify(data));
  }

  /** The title screen's Continue card: flag, empire name and share of the world. */
  private refreshContinue(): void {
    const button = byId("continue", HTMLButtonElement);
    const game = this.loadSave();
    show(button, game !== null);
    if (!game || game.player === null) return;
    const player = game.player;
    byId("continue-flag", HTMLImageElement).src = flagUrl(flagKeyOf(game, player) ?? "");
    byId("continue-name", HTMLElement).textContent = titleOf(game, player);
    const countries = game.empires[player]!.countries;
    byId("continue-meta", HTMLElement).textContent = `${countries} of ${this.world.playableCount} countries · ${formatShare(landShare(game, player))} of the world`;
  }

  private toggleMute(): void {
    this.sound.setMuted(!this.sound.muted);
    this.sound.unlock();
    this.renderMute();
  }

  private renderMute(): void {
    const muted = this.sound.muted;
    const hudButton = byId("mute-btn", HTMLButtonElement);
    hudButton.setAttribute("aria-pressed", String(muted));
    hudButton.setAttribute("aria-label", muted ? "Unmute sound" : "Mute sound");
    hudButton.classList.toggle("is-muted", muted);
    const pauseButton = byId("pause-mute", HTMLButtonElement);
    pauseButton.setAttribute("aria-pressed", String(muted));
    pauseButton.textContent = muted ? "Sound: off" : "Sound: on";
  }

  private restart(): void {
    if (this.playerCountry !== null) this.startGame(this.playerCountry);
  }

  private escape(): void {
    if (this.screen === "playing") {
      if (this.selected !== null) this.select(null);
      else this.setScreen("paused");
    } else if (this.screen === "paused") this.setScreen("playing");
    else if (this.screen === "picker") this.setScreen("home");
  }

  private fitWorld(): void {
    this.camera.flyTo(this.model.landBounds, { padding: 1.0 });
  }

  private findMe(spread = 1.6): void {
    const player = this.game.player;
    if (player === null) return;
    const cluster = this.renderer.empireCluster(this.game, player);
    if (cluster) this.camera.flyTo(expand(cluster.bounds, spread, 36), { padding: 0.75 });
  }

  private select(index: number | null): void {
    this.selected = index;
    this.hud.update(this.game, this.selected);
  }

  private tap(x: number, y: number): void {
    const hit = this.renderer.hitTest(this.camera, x, y);
    this.select(hit === this.selected ? null : hit);
  }

  private attack(): void {
    const player = this.game.player;
    if (this.screen !== "playing" || player === null || this.selected === null) return;
    const army = sendArmy(this.game, player, this.selected, this.hud.strength);
    if (army) {
      this.hud.firedAnimation();
      this.sound.play(LAUNCH_CUES[leadUnit(army.units)]);
    }
    this.hud.update(this.game, this.selected);
  }

  /** One press of a shop button: a tank, warship or jet, or a batch of infantry. */
  private buy(kind: UnitKind): void {
    const player = this.game.player;
    if (this.screen !== "playing" || player === null) return;
    this.hud.selectUnit(kind);
    if (buyUnit(this.game, player, kind) > 0) {
      this.hud.boughtAnimation(kind);
      this.sound.play(BUY_CUES[kind]);
    }
    this.hud.update(this.game, this.selected);
  }

  /** The historical empire the player could proclaim right now, if any. */
  private formable(): HistoricEmpire | null {
    const player = this.game.player;
    return player === null || this.game.status.kind !== "playing" ? null : (formableEmpires(this.game, player)[0] ?? null);
  }

  /** Show (with a flourish the first time) or hide the "Form the X" button. */
  private refreshFormable(): void {
    const button = byId("form", HTMLButtonElement);
    const historic = this.screen === "playing" ? this.formable() : null;
    const id = historic?.id ?? null;
    if (id === this.offeredEmpire) return;
    this.offeredEmpire = id;
    show(button, historic !== null);
    button.classList.remove("is-new");
    if (!historic) return;
    byId("form-flag", HTMLImageElement).src = flagUrl(historicFlagKey(historic));
    byId("form-label", HTMLElement).textContent = `Form the ${historic.name}`;
    button.setAttribute("aria-label", `Form the ${historic.name}`);
    void button.offsetWidth;
    button.classList.add("is-new");
    this.cue("fanfare");
    this.hud.announce(`Every core land is yours: you can form the ${historic.name}!`, "good");
    const center = this.renderer.empireCluster(this.game, this.game.player!)?.label;
    if (center) this.renderer.effects.burst(center, ["#f4c15d", "#fff4d6", "#ffe2a3"], 34, 170);
  }

  /** Proclaim the offered historical empire. */
  private formEmpire(): void {
    const player = this.game.player;
    const historic = this.formable();
    if (this.screen !== "playing" || player === null || !historic) return;
    formEmpire(this.game, player, historic.id);
    this.handleEvents();
    this.refreshFormable();
    this.hud.update(this.game, this.selected);
  }

  /** The player's proclamation: new flag and name centre-stage, gold everywhere. */
  private proclaim(historic: HistoricEmpire): void {
    const banner = byId("proclaim", HTMLDivElement);
    byId("proclaim-flag", HTMLImageElement).src = flagUrl(historicFlagKey(historic));
    byId("proclaim-name", HTMLElement).textContent = historic.name;
    const empire = this.game.empires[this.game.player!]!;
    byId("proclaim-bonus", HTMLElement).textContent = `+${Math.round(FORMED_INCOME_BONUS * 100)}% income · now ×${Math.round(empire.cities * (1 + FORMED_INCOME_BONUS * empire.formed.length) * 10) / 10}`;
    show(banner, false);
    void banner.offsetWidth;
    show(banner, true);
    window.clearTimeout(this.proclaimTimer);
    this.proclaimTimer = window.setTimeout(() => show(banner, false), 3600);
    const center = this.renderer.empireCluster(this.game, this.game.player!)?.label;
    if (center) {
      this.renderer.effects.burst(center, ["#f4c15d", "#fff4d6", "#ffffff", this.renderer.empireColor(this.game, this.game.player!)], 70, 260);
      this.renderer.effects.float(historic.name, center, "#ffe2a3", this.time, 24);
    }
    this.renderer.effects.shake = 0.8;
    this.cue("victory");
  }

  /** Pause menu: every historical empire with your progress towards it. */
  private renderEmpireList(): void {
    const player = this.game.player;
    const list = byId("empire-list", HTMLOListElement);
    if (player === null) return list.replaceChildren();
    const rows = HISTORIC_EMPIRES.map((historic) => {
      const progress = coreProgress(this.game, player, historic);
      const holder = formedBy(this.game, historic.id);
      const needs = historic.requires !== null && !this.game.empires[player]!.formed.includes(historic.requires) ? historicById.get(historic.requires) : undefined;
      return { historic, progress, holder, needs };
    }).sort((a, b) => {
      const rank = (r: typeof a): number => (r.holder === player ? 0 : r.holder !== null ? 2 : 1);
      return rank(a) - rank(b) || b.progress.owned / b.progress.total - a.progress.owned / a.progress.total || a.historic.name.localeCompare(b.historic.name);
    });
    list.replaceChildren(
      ...rows.map(({ historic, progress, holder, needs }) => {
        const item = document.createElement("li");
        item.className = "empire-row";
        const flag = document.createElement("img");
        flag.alt = "";
        flag.src = flagUrl(historicFlagKey(historic));
        const name = document.createElement("span");
        name.className = "empire-row__name";
        name.textContent = historic.name;
        const count = document.createElement("span");
        count.className = "empire-row__count";
        const bar = document.createElement("span");
        bar.className = "empire-row__bar";
        const fill = document.createElement("span");
        fill.style.width = `${(progress.owned / progress.total) * 100}%`;
        bar.append(fill);
        if (holder === player) {
          item.classList.add("is-mine");
          count.textContent = "Formed";
          fill.style.width = "100%";
        } else if (holder !== null) {
          item.classList.add("is-taken");
          count.textContent = `Formed by ${empireName(this.game, holder)}`;
        } else {
          if (progress.owned === progress.total && !needs) item.classList.add("is-ready");
          count.textContent = `${progress.owned}/${progress.total} core lands${needs ? ` · needs ${needs.name}` : ""}`;
        }
        item.title = `Core lands: ${historic.cores.map((id) => this.world.territories[this.world.byId.get(id)!]!.name).join(", ")}`;
        item.append(flag, name, count, bar);
        return item;
      }),
    );
  }

  private refreshReachable(): void {
    const player = this.game.player;
    this.reachable = player === null || !this.game.empires[player]?.alive ? null : reachableTargets(this.game, player);
  }

  private handleEvents(): void {
    const state = this.game;
    const events: GameEvent[] = state.events;
    if (events.length === 0) return;
    state.events = [];
    const inGame = state.player !== null;
    let ownershipChanged = false;
    for (const event of events) {
      if (event.type === "capture") {
        ownershipChanged = true;
        this.onCapture(event.territory, event.from, event.to, event.at);
      } else if (event.type === "repelled" && inGame) {
        const territory = this.world.territories[event.territory]!;
        if (event.attacker === state.player) {
          this.renderer.effects.float("Repelled", event.at, "#ffb3a6", this.time, 14);
          this.hud.announce(`Your attack on ${territory.name} was repelled`, "bad");
        } else if (event.defender === state.player) {
          this.renderer.effects.float("Held!", event.at, "#ffe2a3", this.time, 14);
        }
      } else if (event.type === "shattered" && inGame) {
        const territory = this.world.territories[event.territory]!;
        this.renderer.effects.burst(event.at, ["#ffd48a", "#ff8a6b", "#ffffff"], 16, 120);
        if (event.attacker === state.player) {
          this.renderer.effects.float("Shattered!", event.at, "#ffd48a", this.time, 15);
          this.hud.announce(`Your strike shattered ${territory.name}'s defence. Send infantry or tanks to take it`, "good");
          this.cue("shatter");
        } else if (event.defender === state.player) {
          this.renderer.effects.float("Bombed!", event.at, "#ffb3a6", this.time, 14);
          this.hud.announce(`${territory.name}'s garrison was wiped out by an air or sea strike`, "bad");
          this.cue("shatter");
        }
      } else if (event.type === "formed") {
        this.renderer.invalidate();
        const historic = historicById.get(event.historic)!;
        if (event.empire === state.player) {
          this.proclaim(historic);
          this.hud.announce(`You proclaimed the ${historic.name}`, "good");
        } else if (inGame) {
          const founder = this.world.territories[event.empire]!.name;
          this.hud.announce(`${founder} proclaims the ${historic.name}`, "neutral");
        }
      } else if (event.type === "eliminated" && inGame && event.empire !== state.player && event.by !== state.player && this.isNewsworthy(event.empire, event.by)) {
        // The player's own conquests are already announced as captures.
        const fallen = this.world.territories[event.empire]!.name;
        const by = event.by === NEUTRAL ? "" : ` to ${titleInSentence(state, event.by)}`;
        this.hud.announce(`${fallen} has fallen${by}`, "neutral");
      }
    }
    if (ownershipChanged) this.refreshReachable();
  }

  /** Only neighbours' falls and big empires' conquests make the ticker, so it never spams. */
  private isNewsworthy(fallen: number, by: number): boolean {
    const conqueror = by === NEUTRAL ? null : this.game.empires[by];
    return (this.reachable?.has(fallen) ?? false) || (conqueror?.territories.length ?? 0) >= 6;
  }

  private onCapture(territory: number, from: number, to: number, at: readonly [number, number]): void {
    const state = this.game;
    const shape = this.model.shapes[territory]!;
    const b = shape.bounds;
    const corners: Array<[number, number]> = [
      [b.minX, b.minY],
      [b.maxX, b.minY],
      [b.minX, b.maxY],
      [b.maxX, b.maxY],
    ];
    const maxRadius = Math.max(...corners.map(([x, y]) => Math.hypot(x - at[0], y - at[1])));
    const previousFill = from === NEUTRAL ? "#c9c2b3" : this.renderer.isFlagged(state, from) ? this.renderer.empireColor(state, from) : "#e9dab8";
    const color = this.renderer.empireColor(state, to);
    const isPlayer = to === state.player;
    const lostByPlayer = from === state.player && state.player !== null;
    // Big lands flood more slowly so the wipe reads at any zoom.
    const duration = Math.min(1.6, 0.7 + Math.sqrt(maxRadius) * 0.08);
    this.renderer.effects.addRipple({ territory, center: at, start: this.time, duration, previousFill, color, maxRadius });
    this.renderer.effects.burst(at, [color, "#ffe7ad", "#ffffff"], isPlayer ? 26 : 10, isPlayer ? 150 : 90);
    const name = this.world.territories[territory]!.name;
    if (isPlayer) {
      this.capturedThisGame = true;
      this.cue("capture");
      this.renderer.effects.float(`+${name}`, at, "#ffe2a3", this.time, 17);
      const cities = this.world.territories[territory]!.cities.length;
      if (cities > 0) this.renderer.effects.float(`+${citiesLabel(cities)}`, [at[0], at[1] + 30 / this.camera.zoom], "#f4c15d", this.time + 0.25, 15);
      this.renderer.effects.shake = 0.55;
      this.hud.announce(`${name} joins your empire`, "good");
      if (this.selected === territory) this.selected = null;
    } else if (lostByPlayer) {
      this.cue("loss");
      this.renderer.effects.float(`−${name}`, at, "#ffb3a6", this.time, 16);
      this.hud.announce(`${name} was taken by ${titleInSentence(state, to)}`, "bad");
    }
  }

  private checkEnd(): void {
    const state = this.game;
    const status = state.status;
    if (status.kind === "playing" || state.player === null || this.screen !== "playing" || this.endTimer !== null) return;
    this.input.enabled = false;
    this.selected = null;
    removeStored(StorageKeys.save);
    this.coach.hide();
    // The world is yours: your flag washes over every continent before the end card.
    const winner = status.kind === "won" ? state.player : null;
    if (winner !== null) {
      const center = this.renderer.empireCluster(state, winner)?.label ?? null;
      if (center) {
        this.finale = { empire: winner, center, start: this.time };
        this.camera.flyTo(this.model.landBounds, { padding: 1.0 });
      }
    }
    show(this.screens.controls, false);
    this.cue(status.kind === "won" ? "victory" : "defeat");
    const delay = this.finale ? FINALE_SECONDS + 0.8 : END_DELAY_SECONDS;
    this.endTimer = window.setTimeout(() => {
      this.endTimer = null;
      this.showEnd();
    }, delay * 1000);
  }

  private cue(cue: Cue): void {
    this.sound.play(cue);
    if (!this.sound.muted && (cue === "capture" || cue === "loss" || cue === "victory")) this.gamepad.rumble(cue);
  }

  // ---------- Controller ----------

  private toast(message: string): void {
    const toast = byId("toast", HTMLDivElement);
    toast.textContent = message;
    show(toast, false);
    void toast.offsetWidth; // restart the CSS animation
    show(toast, true);
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => show(toast, false), 2600);
  }

  /** Swap on-screen hints between controller glyphs and touch/mouse wording. */
  private setInputMode(usingPad: boolean): void {
    document.body.dataset.input = usingPad ? "gamepad" : "pointer";
    this.coach.setControllerHints(usingPad);
    if (usingPad) {
      const root = this.menuRoot();
      if (root && !root.contains(document.activeElement)) this.focusables(root)[0]?.focus();
    }
  }

  private handlePad(pad: PadFrame, dt: number): void {
    if (pad.pressed.size > 0) this.sound.unlock();
    if (this.screen === "playing") {
      if (this.game.status.kind === "playing") this.padInGame(pad, dt);
    } else this.padInMenu(pad);
    this.markPadFocus();
  }

  /**
   * Mirror focus into `data-pad-focus` for the controller focus ring: `:focus` only
   * matches while the window itself has OS focus, which a controller player may not
   * have given it (an overlay, another window clicked last).
   */
  private markPadFocus(): void {
    const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    for (const el of document.querySelectorAll<HTMLElement>("[data-pad-focus]")) if (el !== focused) delete el.dataset.padFocus;
    if (focused) focused.dataset.padFocus = "";
  }

  private padInGame(pad: PadFrame, dt: number): void {
    const [lx, ly] = pad.leftStick;
    if (lx !== 0 || ly !== 0) this.camera.panBy(-lx * PAD_PAN_SPEED * dt, -ly * PAD_PAN_SPEED * dt, true);
    const zoom = pad.rightTrigger - pad.leftTrigger;
    if (Math.abs(zoom) > 0.05) this.camera.zoomAt(Math.exp(zoom * PAD_ZOOM_RATE * dt), this.camera.width / 2, this.camera.height / 2, true);
    if (pad.aim) this.aimTarget(pad.aim);
    const pressed = pad.pressed;
    if (pressed.has("a")) {
      if (this.coach.spotlightPlayer) this.coach.acknowledge();
      else this.attack();
    }
    if (pressed.has("b")) this.select(null);
    if (pressed.has("x")) this.hud.setStrength(cycleStrength(this.hud.strength));
    if (pad.repeated.has("y")) this.buy(this.hud.selectedUnit);
    // D-pad: up/down picks the unit Y buys, left/right the share of the army to send.
    if (pad.repeated.has("up")) this.pickUnit(-1);
    if (pad.repeated.has("down")) this.pickUnit(1);
    if (pad.repeated.has("left")) this.hud.setStrength(stepStrength(this.hud.strength, -1));
    if (pad.repeated.has("right")) this.hud.setStrength(stepStrength(this.hud.strength, 1));
    if (pressed.has("rs")) this.findMe();
    if (pressed.has("ls")) this.formEmpire();
    if (pressed.has("lb")) this.cycleTarget(-1);
    if (pressed.has("rb")) this.cycleTarget(1);
    if (pressed.has("view")) this.fitWorld();
    if (pressed.has("menu")) this.setScreen("paused");
  }

  private pickUnit(step: 1 | -1): void {
    this.hud.selectUnit(cycleUnit(this.hud.selectedUnit, step));
    this.hud.update(this.game, this.selected);
    this.sound.play("tick");
  }

  /** Reachable targets as direction-pickable points (their label anchors). */
  private targetCandidates(): Candidate[] {
    return [...(this.reachable ?? [])].map((id) => ({ id, at: this.model.shapes[id]!.label }));
  }

  /** Where directional picking starts: the current target, else the heart of your empire. */
  private aimOrigin(): Vector | null {
    if (this.selected !== null) return this.model.shapes[this.selected]!.label;
    const player = this.game.player;
    return player === null ? null : (this.renderer.empireCluster(this.game, player)?.label ?? null);
  }

  private aimTarget(direction: Vector): void {
    const origin = this.aimOrigin();
    if (!origin) return;
    const pick = pickInDirection(origin, direction, this.targetCandidates(), this.selected);
    if (pick === null) return;
    this.select(pick);
    this.keepOnScreen(pick);
    this.sound.play("tick");
  }

  private cycleTarget(step: 1 | -1): void {
    const player = this.game.player;
    const origin = player === null ? null : (this.renderer.empireCluster(this.game, player)?.label ?? null);
    if (!origin) return;
    const pick = cycleByDistance(origin, this.targetCandidates(), this.selected, step);
    if (pick === null) return;
    this.select(pick);
    this.keepOnScreen(pick);
    this.sound.play("tick");
  }

  /** Ease the camera just enough to keep a picked target comfortably in view. */
  private keepOnScreen(index: number): void {
    const label = this.model.shapes[index]!.label;
    const [sx, sy] = this.camera.worldToScreen(label[0], label[1]);
    const margin = Math.min(this.camera.width, this.camera.height) * 0.2;
    const inside = sx > margin && sx < this.camera.width - margin && sy > margin && sy < this.camera.height - margin * 1.6;
    if (!inside) this.camera.flyToPoint(label, this.camera.zoom);
  }

  private menuRoot(): HTMLElement | null {
    switch (this.screen) {
      case "home":
        return this.screens.home;
      case "picker":
        return this.screens.picker;
      case "paused":
        return this.screens.pause;
      case "ended":
        return this.screens.end;
      case "playing":
        return null;
    }
  }

  /**
   * Visible, enabled buttons a controller can focus in a menu. Search is skipped (no
   * typing on a pad) and so are the continent chips, which LB/RB switch directly.
   */
  private focusables(root: HTMLElement): HTMLButtonElement[] {
    return [...root.querySelectorAll<HTMLButtonElement>("button")].filter(
      (b) => !b.disabled && !b.closest("[hidden], #continents") && b.getClientRects().length > 0,
    );
  }

  private padInMenu(pad: PadFrame): void {
    const root = this.menuRoot();
    if (!root) return;
    const buttons = this.focusables(root);
    const current = buttons.find((b) => b === document.activeElement) ?? null;
    // On a controller something is always focused, including just after a screen change;
    // that first focus only shows where you are, so it doesn't also move or press.
    if (!current && document.body.dataset.input === "gamepad") buttons[0]?.focus({ preventScroll: true });
    if (pad.menu && current) {
      const next = pickBoxInDirection(
        buttons.map((b) => b.getBoundingClientRect()),
        buttons.indexOf(current),
        pad.menu,
      );
      const target = next === null ? null : buttons[next];
      if (target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest", inline: "nearest" });
        this.sound.play("tick");
      }
    }
    const pressed = pad.pressed;
    if (pressed.has("a") && current) {
      if (current.classList.contains("card-country")) {
        // Pick the flag, then a second A on "Rise, X" starts.
        current.click();
        byId("start", HTMLButtonElement).focus({ preventScroll: true });
      } else current.click();
    }
    if (pressed.has("b")) this.escape();
    if (pressed.has("menu") && this.screen === "paused") this.setScreen("playing");
    if (this.screen === "picker" && (pressed.has("lb") || pressed.has("rb"))) {
      this.picker.cycleContinent(pressed.has("rb") ? 1 : -1);
      // The focused flag may now be filtered out: land on the first one shown.
      const first = this.focusables(root).find((b) => b.classList.contains("card-country"));
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: "nearest" });
    }
  }

  private showEnd(): void {
    const state = this.game;
    const player = state.player;
    if (player === null) return;
    const empire = state.empires[player]!;
    const territory = this.world.territories[player]!;
    const status = state.status;
    byId("end-flag", HTMLImageElement).src = flagUrl(flagKeyOf(state, player) ?? "");
    const lands = empire.territories.length;
    // On a win the title already names the empire; on a loss, say what it became.
    const empireLine = byId("end-empire", HTMLElement);
    show(empireLine, status.kind !== "won");
    empireLine.textContent = empire.alive
      ? `Your final empire: ${titleOf(state, player)} · ${lands} ${lands === 1 ? "land" : "lands"}`
      : `At its height, ${territory.name} ruled ${formatShare(empire.stats.peakShare)} of the world.`;
    const kicker = byId("end-kicker", HTMLElement);
    const title = byId("end-title", HTMLElement);
    const text = byId("end-text", HTMLElement);
    if (status.kind === "won") {
      kicker.textContent = "Victory";
      title.textContent = titleOf(state, player);
      text.textContent = "Every country on Earth now flies your flag.";
    } else if (status.kind === "lost") {
      kicker.textContent = "Defeat";
      title.textContent = `${territory.name} has fallen`;
      const rival = status.by === NEUTRAL ? "A rival" : titleInSentence(state, status.by).replace(/^the /, "The ");
      text.textContent = `${rival} took your last land.`;
    }
    const minutes = Math.floor(state.time / 60);
    const seconds = Math.floor(state.time % 60);
    const stats: Array<[string, string]> = [
      ["Time", `${minutes}:${String(seconds).padStart(2, "0")}`],
      ["Lands taken", String(empire.stats.captured)],
      ["Peak share", formatShare(empire.stats.peakShare)],
      ["Battles won", String(empire.stats.battlesWon)],
      ["Repelled", String(empire.stats.battlesLost)],
      ["Units sent", formatCount(empire.stats.unitsSent)],
    ];
    byId("end-stats", HTMLElement).replaceChildren(
      ...stats.map(([label, value]) => {
        const item = document.createElement("div");
        const dt = document.createElement("dt");
        dt.textContent = label;
        const dd = document.createElement("dd");
        dd.textContent = value;
        item.append(dt, dd);
        return item;
      }),
    );
    this.setScreen("ended");
    byId("again", HTMLButtonElement).focus({ preventScroll: true });
    this.refreshContinue();
  }

  private frame(now: number): void {
    // rAF timestamps can precede a `performance.now()` taken earlier in the same frame.
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.time += dt;

    const simulating = this.screen === "playing" || this.screen === "home" || this.screen === "picker" || (this.screen === "ended" && this.game.player === null);
    if (simulating) {
      const speed = this.game.player === null ? ATTRACT_SPEED : 1;
      this.simAccumulator += dt * speed;
      let steps = 0;
      while (this.simAccumulator >= SIM_STEP && steps < 8) {
        tick(this.game, SIM_STEP, thinkAi);
        this.simAccumulator -= SIM_STEP;
        steps++;
      }
      if (steps === 8) this.simAccumulator = 0;
      // Restart the attract world when one empire has painted most of it.
      if (this.game.player === null && this.game.time > 600 + ATTRACT_HEAD_START) this.game = this.newAttractGame();
    }
    this.handleEvents();
    this.checkEnd();

    if ((this.screen === "home" || (this.screen === "picker" && this.highlight === null)) && !this.camera.isEasing) {
      // Slow drift across the world behind the title screen.
      this.attractDrift += dt;
      this.camera.panBy(Math.sin(this.attractDrift * 0.07) * 9 * dt, Math.cos(this.attractDrift * 0.05) * 3 * dt, true);
    }

    const pad = this.gamepad.poll(dt);
    if (pad) this.handlePad(pad, dt);
    this.input.update(dt);
    this.camera.update(dt);

    this.hudClock -= dt;
    if (this.hudClock <= 0 && this.game.player !== null) {
      this.hudClock = 0.1;
      this.hud.update(this.game, this.selected);
      this.refreshFormable();
    }

    if (this.screen === "playing") {
      this.saveClock -= dt;
      if (this.saveClock <= 0) {
        this.saveClock = AUTOSAVE_SECONDS;
        this.saveGame();
      }
      this.coach.update(dt, this.selected !== null && (this.reachable?.has(this.selected) ?? false), this.capturedThisGame);
    }

    this.renderer.draw(
      {
        state: this.game,
        time: this.time,
        selected: this.screen === "playing" ? this.selected : null,
        highlight: this.coach.spotlightPlayer && this.screen === "playing" ? this.game.player : this.highlight,
        reachable: this.game.player !== null && this.finale === null ? this.reachable : null,
        finale: this.finale,
      },
      this.camera,
      dt,
    );
    requestAnimationFrame((t) => this.frame(t));
  }
}

async function boot(): Promise<void> {
  const loading = byId("loading", HTMLDivElement);
  const data: TerritoriesFile = territoriesFile;
  const world = createWorld(data.territories);
  const response = await fetch(topologyUrl);
  if (!response.ok) throw new Error(`Map data request failed: HTTP ${response.status}`);
  const topology: unknown = await response.json();
  if (!isTopology(topology)) throw new Error("Map data is not a territories TopoJSON");
  const model = createMapModel(topology, world);
  const app = new App(world, model);
  loading.remove();
  // Dev-only handle for poking at the running game from the console.
  if (import.meta.env.DEV) {
    Reflect.set(window, "__app", app);
    // `__fakePad()` swaps in a scripted controller, for driving the game without hardware.
    Reflect.set(window, "__fakePad", async () => (await import("./input/fake-gamepad.ts")).installFakeGamepad());
  }
  // Deep link straight into a game, e.g. ?play=WLS (handy for testing and sharing).
  const quickStart = world.byId.get(new URLSearchParams(location.search).get("play")?.toUpperCase() ?? "");
  if (quickStart !== undefined && world.territories[quickStart]?.playable) app.startGame(quickStart);
}

boot().catch((error: unknown) => {
  console.error(error);
  const loading = document.getElementById("loading");
  if (loading) loading.textContent = "The map failed to load. Please refresh.";
});
