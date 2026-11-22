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

The generated `src/data/*.json` is checked in, so you only need this when you change the pipeline. `public/flags/` is copied from the `flag-icons` package before every `dev` and `build`.

```sh
pnpm data
```

`scripts/build-data.ts` downloads two Natural Earth 1:50m files into `data/raw/` (git-ignored) the first time: the admin-0 map subunits and the populated places. It dissolves the subunits into one geometry per territory, simplifies to roughly 260 KB of TopoJSON, computes land and sea adjacency, and assigns cities to territories (see below).

`pnpm icons` re-renders the install icons in `public/icons/` from `public/favicon.svg`.

## How to play

- **Goal**: conquer every one of the 199 countries. Unclaimed land (Taiwan, Kosovo, Western Sahara, the Siachen Glacier) is optional. You lose only when your last land falls; an AI ruling most of the world does not end the game.
- **Money**: every city you hold earns 1 coin a second, so a country with 12 cities earns 12×. The HUD shows your cities, income multiplier and share of the world.
- **Recruit**: 35 coins buys 10 troops. Hold the button (or `R`, or `Y` on a controller) to keep buying. It greys out when you can't afford it, and stops when your army is full. Troops don't regenerate on their own, and your treasury holds at most one full army's worth.
- **Attack**: tap a land outlined in gold (a neighbour, or one a short sea hop away), choose 25%, 50% or 100% of your army, and attack. You capture it if your army beats its Defence, and its cities (shown on the target card) start paying you.
- **Historical empires**: own every core land of one of 14 empires (the United Kingdom, Roman Empire, Mali Empire…) and a gold **Form** button appears. Forming it swaps your flag and name for the empire's and adds 25% to your income. Each can be formed once per game, by you or an AI. Some chain: the British Empire needs the United Kingdom first. The pause menu lists every empire with your progress (`4/7 core lands`).
- **Endgame**: once any empire holds 60% of the land or of the countries, every other AI loses heart: their garrisons drain and stop refilling, so the last stand doesn't drag.

### Controls

| Action | Touch / mouse | Keyboard | Controller (standard mapping) |
| --- | --- | --- | --- |
| Pan | drag, on-screen D-pad | arrows / WASD | left stick |
| Zoom | pinch, wheel, `+`/`-` buttons | `+` / `-` | RT in, LT out |
| Pick a target | tap | | D-pad or right stick toward it, LB/RB to cycle |
| Strength | 25/50/100% buttons | `1` / `2` / `3` | X cycles |
| Attack | Attack | Space / Enter | A |
| Recruit (hold to repeat) | Recruit | `R` | Y |
| Form an empire | Form | `E` | L3 (left stick click) |
| Find your empire | centre of the D-pad | `F` | R3 (right stick click) |
| Whole world | globe button | `C` / `M` | View |
| Clear target / pause | | Esc | B / Menu |

Menus are navigable with the D-pad or left stick, A to choose and B to go back. The button glyphs switch to controller labels once a pad is used.

## Decisions worth knowing

- **Country list**: the 193 UN members plus Vatican City and Palestine, with the United Kingdom split into England, Scotland, Wales and Northern Ireland, plus the Faroe Islands. That makes 199 playable countries. `tests/countries.test.ts` checks this.
- **Other land**: dependencies are drawn as part of their sovereign state (the Faroe Islands stay separate). British overseas territories and Crown dependencies belong to England. Somaliland is merged into Somalia, Northern Cyprus into Cyprus, and Crimea into Ukraine. Taiwan, Kosovo, Western Sahara and the Siachen Glacier are neutral, unclaimed land anyone can take. Antarctica is dropped.
- **Ids** are ISO alpha-3 where one exists (`PSE`, `SSD`, `XKX` for Kosovo, `ESH` for Western Sahara) and `ENG`/`SCT`/`WLS`/`NIR` for the home nations.
- **Sea links**: coasts within 650 km can attack each other. Islands with no land border get at least three sea links, so nobody is stranded (the Faroes reach Scotland, Norway and Iceland).
- **Micro-states** keep every vertex through simplification, and are drawn as tappable markers when too small to see.
- **Cities**: Natural Earth's populated places, assigned by point-in-polygon on the full-resolution shapes (snapped to land within 40 km for coastal cities). Every country has its capital, places within 15 km of a bigger one are merged (Delhi and New Delhi), and each territory keeps at most **12 cities**, capital first and then by population, so giants are rich but not unbeatable. That gives 725 cities; 18 countries hit the cap. England also holds the overseas territories' capitals (Douglas, George Town, Stanley). Capital choices for countries with several follow the seat of government (Pretoria, Yamoussoukro, Sucre, Naypyidaw, Ramallah).
- **Empires** are defined, with their core lands and flag notes, in `src/game/empires.ts`. Flags are simple hand-drawn SVGs in `public/empire-flags/`, of public-domain historical designs or, where an empire had no flag, a period banner or emblem. There is deliberately no Nazi Germany or Third Reich, no swastika, no Reichskriegsflagge and no Rising Sun war flag; `tests/empires.test.ts` guards this.
- **Balance**: all tuning lives in `src/game/balance.ts`. AI empires hold off attacking the player for the first 50 seconds. `tests/pacing.test.ts` plays whole games headlessly (a scripted "reasonable player" against the normal AI, 8 seeds each from Brazil, the USA, France, Nigeria, Wales and the Faroes) and checks that nobody stalls and that conquering the world takes roughly 15 to 25 minutes: about 13 from a giant, 16 from a mid-sized start, 19 to 23 from a micro-state.
- **Dev only**: `window.__app` exposes the app instance for debugging. It is stripped from production builds.
