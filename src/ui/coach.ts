import { byId, show } from "./dom.ts";
import { StorageKeys, readStored, writeStored } from "./storage.ts";

/** First-game coach marks: (1) this is you, (2) pick a gold neighbour, (3) choose strength, attack, shop. */
export type CoachStep = "you" | "target" | "attack" | "done";

export interface CoachSignals {
  /** Seconds spent on the current step. */
  elapsed: number;
  /** The player pressed "Got it" (or its controller equivalent). */
  acknowledged: boolean;
  /** A territory the player can attack is selected. */
  targetSelected: boolean;
  /** The player has captured something. */
  captured: boolean;
}

/** The first step moves on by itself after this long. */
const INTRO_SECONDS = 5;

/** Pure step machine, so the flow is testable without a DOM. */
export function nextCoachStep(step: CoachStep, signals: CoachSignals): CoachStep {
  if (step === "done" || signals.captured) return "done";
  switch (step) {
    case "you":
      return signals.acknowledged || signals.elapsed >= INTRO_SECONDS ? "target" : "you";
    case "target":
      return signals.targetSelected ? "attack" : "target";
    case "attack":
      return signals.targetSelected ? "attack" : "target";
  }
}

const COPY: Record<Exclude<CoachStep, "done">, { step: string; text: string; controllerText: string }> = {
  you: {
    step: "1 of 3",
    text: "This glowing land is you. Grow until your flag flies over every country on Earth.",
    controllerText: "This glowing land is you. Grow until your flag flies over every country on Earth.",
  },
  target: {
    step: "2 of 3",
    text: "Tap a land outlined in gold. Those are neighbours, or a short hop across the sea.",
    controllerText: "Push the right stick towards a land outlined in gold to target it. LB and RB step through them.",
  },
  attack: {
    step: "3 of 3",
    text: "Pick how much of your army to send, then hit Attack to beat its Defence. Your cities earn gold: buy tanks to smash borders, warships to cross the sea, jets to strike far away.",
    controllerText: "D-pad left and right pick how much to send, A attacks to beat its Defence. D-pad up and down pick a unit, Y buys it: tanks smash borders, warships cross the sea, jets strike far away.",
  },
};

/** The coach bubble. Shown on a player's first ever game, until their first capture or a skip. */
export class Coach {
  private readonly root = byId("coach", HTMLDivElement);
  private readonly stepLabel = byId("coach-step", HTMLParagraphElement);
  private readonly text = byId("coach-text", HTMLParagraphElement);
  private readonly next = byId("coach-next", HTMLButtonElement);
  private step: CoachStep = "done";
  private elapsed = 0;
  private acknowledged = false;
  private controller = false;

  constructor() {
    this.next.addEventListener("click", () => (this.acknowledged = true));
    byId("coach-skip", HTMLButtonElement).addEventListener("click", () => this.finish());
  }

  get active(): boolean {
    return this.step !== "done";
  }

  /** The player's own land should glow while step 1 shows. */
  get spotlightPlayer(): boolean {
    return this.step === "you";
  }

  /** Begin the tour if this browser has never finished it. */
  start(): void {
    this.step = readStored(StorageKeys.coached) === "1" ? "done" : "you";
    this.elapsed = 0;
    this.acknowledged = false;
    this.render();
  }

  /** Hide without marking the tour as seen (leaving a game mid-tour). */
  hide(): void {
    this.step = "done";
    this.render();
  }

  acknowledge(): void {
    this.acknowledged = true;
  }

  setControllerHints(controller: boolean): void {
    if (this.controller === controller) return;
    this.controller = controller;
    this.render();
  }

  update(dt: number, targetSelected: boolean, captured: boolean): void {
    if (this.step === "done") return;
    this.elapsed += dt;
    const step = nextCoachStep(this.step, { elapsed: this.elapsed, acknowledged: this.acknowledged, targetSelected, captured });
    this.acknowledged = false;
    if (step === this.step) return;
    if (step === "done") return this.finish();
    this.step = step;
    this.elapsed = 0;
    this.render();
  }

  private finish(): void {
    this.step = "done";
    writeStored(StorageKeys.coached, "1");
    this.render();
  }

  private render(): void {
    const step = this.step;
    show(this.root, step !== "done");
    if (step === "done") return;
    const copy = COPY[step];
    this.stepLabel.textContent = `Tip ${copy.step}`;
    this.text.textContent = this.controller ? copy.controllerText : copy.text;
    show(this.next, step === "you");
    this.root.dataset.step = step;
  }
}
