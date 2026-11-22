import "@fontsource-variable/fraunces";
import "@fontsource-variable/fraunces/wght-italic.css";
import "@fontsource-variable/bricolage-grotesque";
import "./style.css";

import territoriesFile from "./data/territories.json";
import topologyUrl from "./data/world.topo.json?url";
import { thinkAi } from "./game/ai.ts";
import { STRENGTHS, WIN_LAND_SHARE } from "./game/balance.ts";
import { NEUTRAL, createGame, landShare, reachableTargets, sendArmy, tick, type GameEvent, type GameState, type Routing } from "./game/game.ts";
import { createWorld, type TerritoriesFile, type World } from "./game/world.ts";
import { createMapModel, createRouting, isTopology, type Bounds, type MapModel } from "./map/model.ts";
import { Camera } from "./render/camera.ts";
import { FlagLibrary, flagUrl } from "./render/flags.ts";
import { MapRenderer } from "./render/renderer.ts";
import { byId, show } from "./ui/dom.ts";
import { Hud, formatShare, formatTroops, titleInSentence, titleOf } from "./ui/hud.ts";
import { MapInput } from "./ui/input.ts";
import { Picker } from "./ui/picker.ts";

type Screen = "home" | "picker" | "playing" | "paused" | "ended";

/** Simulation step; the sim runs in fixed slices for stable AI timing. */
const SIM_STEP = 1 / 20;
/** The title-screen world plays itself a little faster than real games. */
const ATTRACT_SPEED = 2.2;
/** Seconds of AI play simulated before the title screen appears. */
const ATTRACT_HEAD_START = 150;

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
  private endTimer: number | null = null;
  private attractDrift = 0;

  constructor(
    private readonly world: World,
    private readonly model: MapModel,
  ) {
    this.camera = new Camera(model.landBounds);
    const flags = new FlagLibrary(() => this.renderer.invalidate());
    this.renderer = new MapRenderer(this.canvas, model, world, flags);
    this.routing = createRouting(model);
    this.game = this.newAttractGame();
    this.hud = new Hud((strength) => this.hud.setStrength(strength));
    this.input = new MapInput(this.canvas, this.camera, {
      tap: (x, y) => this.tap(x, y),
      attack: () => this.attack(),
      strength: (i) => this.hud.setStrength(STRENGTHS[i] ?? 0.5),
      fit: () => this.fitWorld(),
      findMe: () => this.findMe(),
      escape: () => this.escape(),
    });
    new Picker(
      world,
      (index) => this.preview(index),
      (index) => this.startGame(index),
    );
    this.bindControls();
    this.resize();
    this.camera.flyTo(model.landBounds, { padding: 1.05, immediate: true });
    window.addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.screen === "playing") this.setScreen("paused");
    });
    void document.fonts.ready.then(() => this.renderer.invalidate());
    byId("goal-share", HTMLElement).textContent = formatShare(WIN_LAND_SHARE);
    this.setScreen("home");
    requestAnimationFrame((t) => this.frame(t));
  }

  /** An all-AI world for the title screen, fast-forwarded so rival empires already exist. */
  private newAttractGame(): GameState {
    const game = createGame({ world: this.world, routing: this.routing, player: null, seed: Math.floor(Math.random() * 2 ** 31) });
    for (let t = 0; t < ATTRACT_HEAD_START; t += SIM_STEP * 4) tick(game, SIM_STEP * 4, thinkAi);
    game.events = [];
    this.renderer.effects.clear();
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
    byId("quit", HTMLButtonElement).addEventListener("click", () => {
      this.game = this.newAttractGame();
      this.setScreen("home");
    });
    byId("attack", HTMLButtonElement).addEventListener("click", () => this.attack());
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
    if (screen === "home") this.frameWorldBesideTitle();
    if (screen === "picker") {
      const panel = this.pickerPanelWidth();
      const land = this.model.landBounds;
      const zoom = Math.min((this.camera.width - panel) / (land.maxX - land.minX), this.camera.height / (land.maxY - land.minY)) * 0.96;
      this.camera.flyToPoint([(land.minX + land.maxX) / 2 - panel / 2 / zoom, (land.minY + land.maxY) / 2], zoom);
      byId("start", HTMLButtonElement).focus({ preventScroll: true });
    }
    if (screen === "paused") byId("resume", HTMLButtonElement).focus({ preventScroll: true });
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
    this.playerCountry = index;
    if (this.endTimer !== null) window.clearTimeout(this.endTimer);
    this.endTimer = null;
    this.game = createGame({ world: this.world, routing: this.routing, player: index, seed: Math.floor(Math.random() * 2 ** 31) });
    this.renderer.effects.clear();
    this.selected = null;
    this.refreshReachable();
    this.hud.reset(this.game);
    this.hud.setStrength(0.5);
    this.setScreen("playing");
    this.findMe(3.2);
    const name = this.world.territories[index]!.name;
    this.hud.announce(`${name} rises. Rule ${formatShare(WIN_LAND_SHARE)} of the world to win.`, "good");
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
    if (army) this.hud.firedAnimation();
    this.hud.update(this.game, this.selected);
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
      this.renderer.effects.float(`+${name}`, at, "#ffe2a3", this.time, 17);
      this.renderer.effects.shake = 0.55;
      this.hud.announce(`${name} joins your empire`, "good");
      if (this.selected === territory) this.selected = null;
    } else if (lostByPlayer) {
      this.renderer.effects.float(`−${name}`, at, "#ffb3a6", this.time, 16);
      this.hud.announce(`${name} was taken by ${titleInSentence(state, to)}`, "bad");
    }
  }

  private checkEnd(): void {
    const status = this.game.status;
    if (status.kind === "playing" || this.screen !== "playing" || this.endTimer !== null) return;
    this.input.enabled = false;
    this.endTimer = window.setTimeout(() => {
      this.endTimer = null;
      this.showEnd();
    }, 1400);
  }

  private showEnd(): void {
    const state = this.game;
    const player = state.player;
    if (player === null) return;
    const empire = state.empires[player]!;
    const territory = this.world.territories[player]!;
    const status = state.status;
    byId("end-flag", HTMLImageElement).src = flagUrl(territory.flag ?? "");
    const kicker = byId("end-kicker", HTMLElement);
    const title = byId("end-title", HTMLElement);
    const text = byId("end-text", HTMLElement);
    if (status.kind === "won") {
      kicker.textContent = "Victory";
      title.textContent = titleOf(state, player);
      text.textContent = `Your flag now flies over ${formatShare(landShare(state, player))} of the world's land.`;
    } else if (status.kind === "lost") {
      kicker.textContent = "Defeat";
      title.textContent = status.reason === "conquered" ? `${territory.name} has fallen` : "Outpaced";
      const rival = status.by === NEUTRAL ? "A rival" : titleInSentence(state, status.by).replace(/^the /, "The ");
      text.textContent =
        status.reason === "conquered" ? `${rival} took your last land.` : `${rival} reached ${formatShare(WIN_LAND_SHARE)} of the world before you.`;
    }
    const minutes = Math.floor(state.time / 60);
    const seconds = Math.floor(state.time % 60);
    const stats: Array<[string, string]> = [
      ["Time", `${minutes}:${String(seconds).padStart(2, "0")}`],
      ["Lands taken", String(empire.stats.captured)],
      ["Peak share", formatShare(empire.stats.peakShare)],
      ["Battles won", String(empire.stats.battlesWon)],
      ["Repelled", String(empire.stats.battlesLost)],
      ["Troops sent", formatTroops(empire.stats.troopsSent)],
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

    this.input.update(dt);
    this.camera.update(dt);

    this.hudClock -= dt;
    if (this.hudClock <= 0 && this.game.player !== null) {
      this.hudClock = 0.1;
      this.hud.update(this.game, this.selected);
    }

    this.renderer.draw(
      {
        state: this.game,
        time: this.time,
        selected: this.screen === "playing" ? this.selected : null,
        highlight: this.highlight,
        reachable: this.game.player !== null ? this.reachable : null,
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
  if (import.meta.env.DEV) Reflect.set(window, "__app", app);
  // Deep link straight into a game, e.g. ?play=WLS (handy for testing and sharing).
  const quickStart = world.byId.get(new URLSearchParams(location.search).get("play")?.toUpperCase() ?? "");
  if (quickStart !== undefined && world.territories[quickStart]?.playable) app.startGame(quickStart);
}

boot().catch((error: unknown) => {
  console.error(error);
  const loading = document.getElementById("loading");
  if (loading) loading.textContent = "The map failed to load. Please refresh.";
});
