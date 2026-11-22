# Make Your Country

Pick one of 199 countries, then stretch its flag across the world. Your empire is painted as one giant flag clipped to its land, and it grows from "Wales" to "Kingdom of Wales" to "Welsh Empire" as you conquer.

## Run it

```sh
pnpm install
pnpm dev          # http://localhost:5173 (also on your LAN, for phones)
```

Other scripts: `pnpm typecheck`, `pnpm test`, `pnpm build` (to `dist/`), `pnpm preview`.

Deep link straight into a game with `?play=<ID>`, for example `?play=WLS` or `?play=FRO`.

## Rebuilding the map data

The generated `src/data/*.json` and `public/flags/` are checked in, so you only need this when you change the pipeline.

```sh
mkdir -p data/raw
curl -L -o data/raw/ne_50m_admin_0_map_subunits.geojson \
  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_map_subunits.geojson
pnpm data
```

`scripts/build-data.ts` dissolves Natural Earth 1:50m map subunits into one geometry per territory, simplifies to roughly 260 KB of TopoJSON, computes land and sea adjacency, and copies the flag-icons SVGs the game uses.

## How to play

- Troops build up in your treasury. Larger and more populous lands earn more and defend harder.
- Tap a land outlined in gold (a neighbour, or one a short sea hop away), choose 25%, 50% or 100%, and attack. You capture it if your army beats its defence.
- Hold **40% of the world's land** to win. You lose if your last land falls, or if a rival empire reaches 40% first.
- Controls: drag or arrow keys/WASD to pan, pinch, wheel or `+`/`-` to zoom, `F` to find your empire, `C` for the whole world, `1`/`2`/`3` for strength, Space/Enter to attack, Esc to clear the target or pause. On phones the D-pad, zoom and attack buttons do the same.

## Decisions worth knowing

- **Country list**: the 193 UN members plus Vatican City and Palestine, with the United Kingdom split into England, Scotland, Wales and Northern Ireland, plus the Faroe Islands. That makes 199 playable countries. `tests/countries.test.ts` checks this.
- **Other land**: dependencies are drawn as part of their sovereign state (the Faroe Islands stay separate). British overseas territories and Crown dependencies belong to England. Somaliland is merged into Somalia, Northern Cyprus into Cyprus, and Crimea into Ukraine. Taiwan, Kosovo, Western Sahara and the Siachen Glacier are neutral, unclaimed land anyone can take. Antarctica is dropped.
- **Ids** are ISO alpha-3 where one exists (`PSE`, `SSD`, `XKX` for Kosovo, `ESH` for Western Sahara) and `ENG`/`SCT`/`WLS`/`NIR` for the home nations.
- **Sea links**: coasts within 650 km can attack each other. Islands with no land border get at least three sea links, so nobody is stranded (the Faroes reach Scotland, Norway and Iceland).
- **Micro-states** keep every vertex through simplification, and are drawn as tappable markers when too small to see.
- **Balance**: the player gets a 10% income bonus. AI empires hold off attacking the player for the first 50 seconds. A headless simulation of greedy play finished games in about 4 to 15 minutes depending on the starting country.
- **Dev only**: `window.__app` exposes the app instance for debugging. It is stripped from production builds.
