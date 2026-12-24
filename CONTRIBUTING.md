# Contributing

Loop Courier runs straight from source: browser modules, no framework, no runtime dependencies. Use Node.js 22 or newer.

```bash
npm ci
npm run dev        # http://127.0.0.1:4173, or set PORT
npm run verify     # type check and unit tests
```

For anything you can see or touch, also play it in both engines:

```bash
npx playwright install chromium webkit
PORT=4189 npm run dev &
npm run test:browser
LOOP_COURIER_BROWSER=webkit npm run test:browser
```

The browser run saves screenshots in `output/`. Look at them.

## Project map

| Path | What it does |
| --- | --- |
| `src/engine/city.js` | Seeded street graph, river, bridges, districts, addresses |
| `src/engine/night.js` | Conditions over time, orders, shortest-path tables |
| `src/engine/shift.js` | The simulator, and what a splice does |
| `src/engine/solver.js` | The opponent: greedy insertion and large neighbourhood search |
| `src/engine/ceiling.js` | The proven upper bound, by dynamic programming |
| `src/engine/coach.js` | The turning point: every splice at every minute |
| `src/engine/report.js`, `replay.js` | Where the minutes went, and runs as links |
| `src/view/` | WebGL2 model of the same graph, camera, tape, flat fallback |
| `src/ui/`, `src/game.js` | The chart, the wording and the game itself |
| `src/worker.js` | Runs the solver and the coach off the main thread |
| `src/daily.js` | Precomputed opening screens, written by `scripts/build-daily.mjs` |

`AGENTS.md` holds the rules that keep results reproducible. Read it before touching `src/engine/`.

## Deploying

`npm run build` writes `site/`, a static folder with relative URLs. Vercel builds it from `vercel.json`, and the Pages workflow publishes the same folder on a push to `main`.

## Font

`assets/fonts/anybody.woff2` is a subset of `Anybody[wdth,wght].ttf` from [google/fonts](https://github.com/google/fonts/tree/main/ofl/anybody), under the SIL Open Font License, fetched 2026-12-23. SHA-256 of the source file: `b184bd7e6ca8348bbaecec98951565729d7e89b7872d4898a1f9981342b5b64c`.
