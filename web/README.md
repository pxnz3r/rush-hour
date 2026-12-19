# Rush Hour web view

Three.js 3D view for the Rush Hour supermarket simulation. The view is display-only: it renders state from the Python WebSocket bridge or a recorded replay and never decides an order outcome.

## Quick start

- Requires Node.js 22 or newer.
- Install dependencies: `cd web && npm install`
- Start the live Python bridge (from repo root): `uv run python -m rushhour.serve --fast`
- Start the dev server: `npm run dev`, then open `http://localhost:5173/`
- Lint: `npm run lint`
- Production build: `npm run build`

## Looks

Select a visual look with `?look=<name>` (interface documented in `src/looks/README.md`):

- `diorama` (default): toy-scale cut-away supermarket on a plinth with fixed-palette dithering, ink contours, pool lighting, and animated shoppers and packers.
- `trailer`: eye-level night supermarket with wet-floor planar reflections, neon signage, volumetric haze shafts, rain windows, and filmic color grading.
- `grey`: minimal box-geometry debug view driven directly from `src/layout.js`.

## URL query parameters

- `?look=diorama|trailer|grey`: choose the active look (default `diorama`).
- `?replay=<name>`: play a recorded session from `public/replays/<name>.json` (for example `?replay=demo`, `?replay=t1`, or `?replay=t9`) instead of connecting to the live bridge.
- `?ws=ws://host:port`: override the live WebSocket bridge URL (default `ws://127.0.0.1:8765`).
- `?hud=1`: show the debug HUD on load (press `H` at any time to toggle it).
- `?quality=low|medium|high`: lock the quality tier for `diorama` (default `high`) or `trailer` (default `medium`).
- `?autoquality=1`: enable automatic quality step-down in `diorama` when frame times stay slow.

## Recording replays

With the live bridge running, capture a deterministic replay file to `public/replays/<name>.json` using Node 22+:

```sh
node scripts/record.mjs --out t9 --seconds 25 --restart --rush 60
node scripts/record.mjs --out t1 --seconds 10 --restart --force-payment ok --race golden_mango 20
node scripts/record.mjs --out demo --seconds 90 --restart --demo
```

Supported flags: `--out <name>`, `--seconds N`, `--ws URL`, `--restart`, `--rush N`, `--race PRODUCT N`, `--force-payment ok|fail|timeout|normal`, `--cancel-random N`, and `--demo`.

## Render harness

Headless capture scripts drive the page through `window.__cook.render(t)` and `window.__cook.shot({ camera: { pos, target, fov }, params, t })`.
