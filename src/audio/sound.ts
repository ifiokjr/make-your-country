import { StorageKeys, readStored, writeStored } from "../ui/storage.ts";

export type Cue = "send" | "recruit" | "capture" | "fanfare" | "loss" | "victory" | "defeat" | "tick";

/** Vibration patterns (ms) for cues that deserve a buzz on phones. */
const HAPTICS: Partial<Record<Cue, number | number[]>> = {
  capture: 28,
  fanfare: [30, 50, 30],
  loss: [60, 40, 60],
  victory: [40, 60, 40, 60, 120],
  defeat: [160],
};

interface Note {
  /** Seconds after the cue starts. */
  at: number;
  frequency: number;
  /** Optional glide target. */
  to?: number;
  duration: number;
  type: OscillatorType;
  gain: number;
}

/** Each cue is a handful of tiny synthesized notes: no audio files to load. */
const CUES: Record<Exclude<Cue, "send">, Note[]> = {
  tick: [{ at: 0, frequency: 1320, duration: 0.04, type: "triangle", gain: 0.05 }],
  // Two bright partials a hair apart: a coin landing on a counter.
  recruit: [
    { at: 0, frequency: 1976, duration: 0.06, type: "sine", gain: 0.06 },
    { at: 0.035, frequency: 2637, duration: 0.09, type: "sine", gain: 0.05 },
  ],
  capture: [
    { at: 0, frequency: 523, duration: 0.12, type: "triangle", gain: 0.16 },
    { at: 0.07, frequency: 784, duration: 0.18, type: "triangle", gain: 0.14 },
    { at: 0.07, frequency: 1568, duration: 0.12, type: "sine", gain: 0.04 },
  ],
  // A crown within reach: a quick rising brass-like call.
  fanfare: [
    { at: 0, frequency: 392, duration: 0.12, type: "sawtooth", gain: 0.05 },
    { at: 0.11, frequency: 523, duration: 0.12, type: "sawtooth", gain: 0.05 },
    { at: 0.22, frequency: 659, duration: 0.3, type: "sawtooth", gain: 0.06 },
    { at: 0.22, frequency: 1319, duration: 0.3, type: "sine", gain: 0.03 },
  ],
  loss: [
    { at: 0, frequency: 330, to: 196, duration: 0.32, type: "sawtooth", gain: 0.07 },
    { at: 0, frequency: 165, to: 98, duration: 0.36, type: "sine", gain: 0.14 },
  ],
  victory: [
    { at: 0, frequency: 523, duration: 0.18, type: "triangle", gain: 0.16 },
    { at: 0.16, frequency: 659, duration: 0.18, type: "triangle", gain: 0.16 },
    { at: 0.32, frequency: 784, duration: 0.2, type: "triangle", gain: 0.16 },
    { at: 0.5, frequency: 1047, duration: 0.7, type: "triangle", gain: 0.18 },
    { at: 0.5, frequency: 523, duration: 0.7, type: "sine", gain: 0.1 },
  ],
  defeat: [
    { at: 0, frequency: 392, duration: 0.3, type: "triangle", gain: 0.14 },
    { at: 0.26, frequency: 330, duration: 0.3, type: "triangle", gain: 0.14 },
    { at: 0.52, frequency: 262, to: 247, duration: 0.8, type: "triangle", gain: 0.15 },
  ],
};

/**
 * Synthesized sound effects and phone haptics behind one mute switch.
 * Browsers only allow audio after a user gesture, so the AudioContext is
 * created lazily on the first pointer or key press; until then cues are silent.
 */
export class Sound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private lastTick = 0;
  muted: boolean;

  constructor() {
    this.muted = readStored(StorageKeys.muted) === "1";
    const unlock = (): void => {
      this.unlock();
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
  }

  /** Create or resume the audio graph; call from inside a user gesture (also used for gamepad presses). */
  unlock(): void {
    if (typeof AudioContext === "undefined") return;
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === "suspended") void this.context.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    writeStored(StorageKeys.muted, muted ? "1" : "0");
  }

  play(cue: Cue): void {
    if (this.muted) return;
    const pattern = HAPTICS[cue];
    if (pattern !== undefined && "vibrate" in navigator) navigator.vibrate(pattern);
    const context = this.context;
    const master = this.master;
    if (!context || !master || context.state !== "running") return;
    const now = context.currentTime;
    if (cue === "tick" || cue === "recruit") {
      // UI ticks and held Recruit fire in bursts; keep them from buzzing.
      if (now - this.lastTick < 0.05) return;
      this.lastTick = now;
    }
    if (cue === "send") this.whoosh(context, master, now);
    else for (const note of CUES[cue]) this.note(context, master, now, note);
  }

  private note(context: AudioContext, master: GainNode, now: number, note: Note): void {
    const start = now + note.at;
    const oscillator = context.createOscillator();
    oscillator.type = note.type;
    oscillator.frequency.setValueAtTime(note.frequency, start);
    if (note.to !== undefined) oscillator.frequency.exponentialRampToValueAtTime(note.to, start + note.duration);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(note.gain, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
    oscillator.connect(envelope).connect(master);
    oscillator.start(start);
    oscillator.stop(start + note.duration + 0.02);
  }

  /** Troops marching out: a short band-passed noise sweep. */
  private whoosh(context: AudioContext, master: GainNode, now: number): void {
    const length = Math.floor(context.sampleRate * 0.22);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(500, now);
    filter.frequency.exponentialRampToValueAtTime(2400, now + 0.2);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    source.connect(filter).connect(envelope).connect(master);
    source.start(now);
  }
}
