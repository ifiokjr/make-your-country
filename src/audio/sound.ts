import { StorageKeys, readStored, writeStored } from "../ui/storage.ts";

export type Cue =
  | "tick"
  | "buy-infantry"
  | "buy-tank"
  | "buy-ship"
  | "buy-jet"
  | "launch-infantry"
  | "launch-tank"
  | "launch-ship"
  | "launch-jet"
  | "shatter"
  | "capture"
  | "fanfare"
  | "loss"
  | "victory"
  | "defeat";

/** Vibration patterns (ms) for cues that deserve a buzz on phones. */
const HAPTICS: Partial<Record<Cue, number | number[]>> = {
  capture: 28,
  shatter: 20,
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

/** A burst of filtered white noise: footsteps, engines, wakes and jet roar. */
interface Noise {
  at: number;
  duration: number;
  filter: BiquadFilterType;
  /** Filter frequency sweeps from `from` to `to` over the burst. */
  from: number;
  to: number;
  q: number;
  gain: number;
}

interface Voice {
  notes: Note[];
  noise?: Noise[];
}

/** Two bright partials a hair apart: a coin landing on a counter. Every purchase starts with it. */
const COIN: Note[] = [
  { at: 0, frequency: 1976, duration: 0.06, type: "sine", gain: 0.05 },
  { at: 0.035, frequency: 2637, duration: 0.09, type: "sine", gain: 0.04 },
];

/** Each cue is a handful of tiny synthesized notes and noise bursts: no audio files to load. */
const CUES: Record<Cue, Voice> = {
  tick: { notes: [{ at: 0, frequency: 1320, duration: 0.04, type: "triangle", gain: 0.05 }] },
  // Purchases: the coin, then a hint of what you bought.
  "buy-infantry": {
    notes: COIN,
    noise: [{ at: 0.05, duration: 0.05, filter: "bandpass", from: 2200, to: 1800, q: 3, gain: 0.08 }],
  },
  "buy-tank": {
    notes: [...COIN, { at: 0.06, frequency: 72, to: 58, duration: 0.28, type: "sawtooth", gain: 0.07 }],
    noise: [{ at: 0.06, duration: 0.28, filter: "lowpass", from: 260, to: 140, q: 0.8, gain: 0.12 }],
  },
  "buy-ship": {
    notes: [
      ...COIN,
      { at: 0.08, frequency: 110, duration: 0.36, type: "triangle", gain: 0.1 },
      { at: 0.08, frequency: 165, duration: 0.36, type: "triangle", gain: 0.06 },
    ],
  },
  "buy-jet": {
    notes: COIN,
    noise: [{ at: 0.05, duration: 0.32, filter: "highpass", from: 900, to: 4200, q: 0.9, gain: 0.08 }],
  },
  // Launches: the march, the rumble, the horn and the roar.
  "launch-infantry": {
    notes: [],
    noise: [
      { at: 0, duration: 0.22, filter: "bandpass", from: 500, to: 2400, q: 1.4, gain: 0.2 },
      { at: 0.09, duration: 0.05, filter: "bandpass", from: 1600, to: 1400, q: 4, gain: 0.08 },
      { at: 0.18, duration: 0.05, filter: "bandpass", from: 1600, to: 1400, q: 4, gain: 0.07 },
    ],
  },
  "launch-tank": {
    notes: [{ at: 0, frequency: 62, to: 48, duration: 0.5, type: "sawtooth", gain: 0.09 }],
    noise: [{ at: 0, duration: 0.55, filter: "lowpass", from: 340, to: 110, q: 1, gain: 0.22 }],
  },
  "launch-ship": {
    notes: [
      { at: 0, frequency: 98, duration: 0.6, type: "triangle", gain: 0.13 },
      { at: 0, frequency: 147, duration: 0.6, type: "triangle", gain: 0.08 },
    ],
    noise: [{ at: 0.05, duration: 0.6, filter: "lowpass", from: 900, to: 300, q: 0.7, gain: 0.09 }],
  },
  "launch-jet": {
    notes: [{ at: 0, frequency: 380, to: 1200, duration: 0.5, type: "sine", gain: 0.03 }],
    noise: [{ at: 0, duration: 0.65, filter: "highpass", from: 600, to: 5200, q: 0.8, gain: 0.17 }],
  },
  // Ships or jets wiped out a garrison: a dull boom.
  shatter: {
    notes: [{ at: 0, frequency: 90, to: 40, duration: 0.45, type: "sine", gain: 0.2 }],
    noise: [{ at: 0, duration: 0.45, filter: "lowpass", from: 1400, to: 120, q: 0.8, gain: 0.2 }],
  },
  capture: {
    notes: [
      { at: 0, frequency: 523, duration: 0.12, type: "triangle", gain: 0.16 },
      { at: 0.07, frequency: 784, duration: 0.18, type: "triangle", gain: 0.14 },
      { at: 0.07, frequency: 1568, duration: 0.12, type: "sine", gain: 0.04 },
    ],
  },
  // A crown within reach: a quick rising brass-like call.
  fanfare: {
    notes: [
      { at: 0, frequency: 392, duration: 0.12, type: "sawtooth", gain: 0.05 },
      { at: 0.11, frequency: 523, duration: 0.12, type: "sawtooth", gain: 0.05 },
      { at: 0.22, frequency: 659, duration: 0.3, type: "sawtooth", gain: 0.06 },
      { at: 0.22, frequency: 1319, duration: 0.3, type: "sine", gain: 0.03 },
    ],
  },
  loss: {
    notes: [
      { at: 0, frequency: 330, to: 196, duration: 0.32, type: "sawtooth", gain: 0.07 },
      { at: 0, frequency: 165, to: 98, duration: 0.36, type: "sine", gain: 0.14 },
    ],
  },
  victory: {
    notes: [
      { at: 0, frequency: 523, duration: 0.18, type: "triangle", gain: 0.16 },
      { at: 0.16, frequency: 659, duration: 0.18, type: "triangle", gain: 0.16 },
      { at: 0.32, frequency: 784, duration: 0.2, type: "triangle", gain: 0.16 },
      { at: 0.5, frequency: 1047, duration: 0.7, type: "triangle", gain: 0.18 },
      { at: 0.5, frequency: 523, duration: 0.7, type: "sine", gain: 0.1 },
    ],
  },
  defeat: {
    notes: [
      { at: 0, frequency: 392, duration: 0.3, type: "triangle", gain: 0.14 },
      { at: 0.26, frequency: 330, duration: 0.3, type: "triangle", gain: 0.14 },
      { at: 0.52, frequency: 262, to: 247, duration: 0.8, type: "triangle", gain: 0.15 },
    ],
  },
};

/** Cues that fire in bursts (held shop buttons, menu ticks) play at most this often. */
const MIN_REPEAT_SECONDS: Partial<Record<Cue, number>> = {
  tick: 0.05,
  "buy-infantry": 0.07,
  "buy-tank": 0.1,
  "buy-ship": 0.1,
  "buy-jet": 0.1,
  shatter: 0.15,
};

/**
 * Synthesized sound effects and phone haptics behind one mute switch.
 * Browsers only allow audio after a user gesture, so the AudioContext is
 * created lazily on the first pointer or key press; until then cues are silent.
 */
export class Sound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly lastPlayed = new Map<Cue, number>();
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
    const gap = MIN_REPEAT_SECONDS[cue];
    if (gap !== undefined) {
      if (now - (this.lastPlayed.get(cue) ?? -Infinity) < gap) return;
      this.lastPlayed.set(cue, now);
    }
    const voice = CUES[cue];
    for (const note of voice.notes) this.note(context, master, now, note);
    for (const noise of voice.noise ?? []) this.noise(context, master, now, noise);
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

  private noise(context: AudioContext, master: GainNode, now: number, noise: Noise): void {
    const start = now + noise.at;
    const length = Math.max(1, Math.floor(context.sampleRate * noise.duration));
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = noise.filter;
    filter.Q.value = noise.q;
    filter.frequency.setValueAtTime(noise.from, start);
    filter.frequency.exponentialRampToValueAtTime(noise.to, start + noise.duration);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(noise.gain, start + Math.min(0.03, noise.duration / 3));
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + noise.duration);
    source.connect(filter).connect(envelope).connect(master);
    source.start(start);
  }
}
