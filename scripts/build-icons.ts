/**
 * Renders the install icons from `public/favicon.svg`:
 *
 * - `icons/icon-192.png`, `icons/icon-512.png`: the favicon as-is (purpose "any").
 * - `icons/icon-maskable-192.png`, `icons/icon-maskable-512.png`: full-bleed background with
 *   the art inside the 80% safe zone, so Android's circle/squircle masks never crop it.
 * - `icons/apple-touch-icon.png` (180px): full-bleed, since iOS rounds the corners itself.
 *
 * Run with: `pnpm icons`. The PNGs are small brand assets and are committed.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FAVICON = join(ROOT, "public/favicon.svg");
const OUT = join(ROOT, "public/icons");

/** The favicon's own tile colour, reused as the full-bleed background. */
const TILE = "#0b2a3a";

const favicon = readFileSync(FAVICON, "utf8");
const viewBox = /viewBox="([^"]+)"/.exec(favicon)?.[1];
// The art is everything after the favicon's rounded background tile.
const art = /<rect[^>]*\/>([\s\S]*)<\/svg>/.exec(favicon)?.[1];
if (viewBox !== "0 0 64 64" || !art) throw new Error("favicon.svg changed shape: expected a 64×64 tile <rect/> followed by the art");

/** The art on a square, edge-to-edge tile, scaled around the centre. */
function fullBleed(scale: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${TILE}"/><g transform="translate(32 32) scale(${scale}) translate(-32 -32)">${art}</g></svg>`;
}

function render(svg: string, size: number, file: string): void {
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
  const path = join(OUT, file);
  writeFileSync(path, png);
  console.log(`${file}: ${size}×${size}, ${(statSync(path).size / 1024).toFixed(1)} KB`);
}

mkdirSync(OUT, { recursive: true });
render(favicon, 192, "icon-192.png");
render(favicon, 512, "icon-512.png");
render(fullBleed(0.72), 192, "icon-maskable-192.png");
render(fullBleed(0.72), 512, "icon-maskable-512.png");
render(fullBleed(0.86), 180, "apple-touch-icon.png");
