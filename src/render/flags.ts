/** Rasterised flag plus its signature colour, ready for fast canvas drawing. */
export interface FlagArt {
  image: HTMLCanvasElement;
  /** Most characteristic colour, used for borders, troops and overseas fills. */
  color: string;
  rgb: readonly [number, number, number];
}

const RASTER_WIDTH = 640;
const RASTER_HEIGHT = 480;

/** URL for a flag key: a flag-icons code ("gb-wls") or a historical flag ("empire/roman-empire"). */
export function flagUrl(key: string): string {
  const historic = /^empire\/([a-z-]+)$/.exec(key);
  return historic ? `${import.meta.env.BASE_URL}empire-flags/${historic[1]}.svg` : `${import.meta.env.BASE_URL}flags/${key}.svg`;
}

/**
 * Picks the colour that best represents a flag: frequent, but biased towards
 * saturated colours so Japan reads as red rather than white.
 */
function signatureColor(ctx: CanvasRenderingContext2D, width: number, height: number): [number, number, number] {
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  }
  let best: [number, number, number] = [200, 180, 140];
  let bestScore = -1;
  for (const bucket of buckets.values()) {
    const r = bucket.r / bucket.count;
    const g = bucket.g / bucket.count;
    const b = bucket.b / bucket.count;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const score = bucket.count * (0.25 + saturation * 1.5);
    if (score > bestScore) {
      bestScore = score;
      best = [Math.round(r), Math.round(g), Math.round(b)];
    }
  }
  return best;
}

/**
 * flag-icons SVGs only carry a viewBox; some browsers refuse to draw such
 * images onto a canvas, so give them explicit pixel dimensions first.
 */
async function rasterize(code: string): Promise<HTMLCanvasElement> {
  const response = await fetch(flagUrl(code));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const svg = (await response.text()).replace(/<svg\b(?![^>]*\bwidth=)/, `<svg width="${RASTER_WIDTH}" height="${RASTER_HEIGHT}" preserveAspectRatio="none"`);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = RASTER_WIDTH;
    canvas.height = RASTER_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    ctx.drawImage(image, 0, 0, RASTER_WIDTH, RASTER_HEIGHT);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Loads flag SVGs on demand and caches them as canvases. */
export class FlagLibrary {
  private readonly art = new Map<string, FlagArt>();
  private readonly pending = new Set<string>();
  private readonly failed = new Set<string>();

  constructor(private readonly onLoad: (code: string) => void) {}

  get(code: string): FlagArt | null {
    const art = this.art.get(code);
    if (art) return art;
    void this.load(code);
    return null;
  }

  load(code: string): Promise<void> {
    if (this.art.has(code) || this.pending.has(code) || this.failed.has(code)) return Promise.resolve();
    this.pending.add(code);
    return rasterize(code)
      .then((image) => {
        const sample = document.createElement("canvas");
        sample.width = 48;
        sample.height = 36;
        const sampleCtx = sample.getContext("2d", { willReadFrequently: true });
        if (!sampleCtx) throw new Error("2D canvas unavailable");
        sampleCtx.drawImage(image, 0, 0, sample.width, sample.height);
        const rgb = signatureColor(sampleCtx, sample.width, sample.height);
        this.art.set(code, { image, rgb, color: `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})` });
        this.onLoad(code);
      })
      .catch((error: unknown) => {
        // Keep playing with the fallback colour rather than retrying every frame.
        this.failed.add(code);
        console.warn(`Flag ${code} failed to load`, error);
      })
      .finally(() => this.pending.delete(code));
  }
}
