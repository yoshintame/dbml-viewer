# dbml-viewer

Prototype: deterministic ER-diagram layout for DBML schemas, evaluated against hand layouts made in dbdiagram.io. It answers one question before a custom DBML viewer is built: can an optimizer place tables at least as well as a person does by hand?

The prototype has no UI. It produces static SVGs, blind comparison pages and metric tables.

## Usage

```sh
mise install
bun install
bun run hola:build      # optional: builds the HOLA baseline into .cache/hola (needs clang++ and network)
bun run bench           # every fixture x every variant -> out/
bun run src/cli.ts layout fixtures/public/sakila.dbml -o sakila.json --svg sakila.svg
bun run src/cli.ts layout edited.dbml --prev sakila.json -o edited.json
bun run test
bun run typecheck
```

`bench` options: `--only a,b` limits fixtures, `--stability a,b` chooses the fixtures that get the edit scenarios (default `sakila,northwind`, the public fixtures with TableGroups; pass private fixtures here by name), `--scale 0.5` scales optimizer iterations, `--hola <path>` overrides the HOLA binary (also `HOLA_CLI`; `.cache/hola/hola-cli` is picked up automatically).

Bench output, all under the gitignored `out/`:

| File | What |
| --- | --- |
| `out/index.html` | links to the per-schema comparison pages |
| `out/<schema>/index.html`, `out/<schema>/<A..E>.svg` | blind comparison: variants side by side in a seeded shuffled order, labelled A, B, C... |
| `out/<schema>/<A..E>.html` | full view of one label: the SVG fitted to the window, wheel zoom, drag to pan, double-click to fit |
| `out/<schema>/<A..E>.json` | layout JSON of one label |
| `out/metrics.html`, `out/metrics.md`, `out/metrics.json` | metrics per schema x label (no variant names), libavoid timing, stability table |
| `out/keys.md`, `out/keys/<schema>.json` | which label is which variant, with runtime, routing calls and notes; open after judging |

The layout JSON holds table rectangles, TableGroup boxes and the routed polyline of every ref (`{ schema, tables[], groups[], edges[{ refId, source, target, points[] }] }`).

## Fixtures

- `fixtures/public/`: Sakila, Chinook, Northwind and WideWorldImporters as DBML; sources and licenses are in `fixtures/public/README.md`.
- `fixtures/private/` is gitignored. It holds work schemas; a `<name>.dbdiagram` next to `<name>.dbml` adds the hand layout from `defaultView.tablePositions` as the `hand` variant.

## How it works

| Module | Role |
| --- | --- |
| `src/schema` | `@dbml/core` -> tables, fields, refs (first field of composite FKs), TableGroups. Non-`public` tables are `schema.table`. |
| `src/geometry` | Table = rectangle: header 32 px, one 32 px row per field, width estimated from content (min 200, max 400). Calibrated on a dbdiagram screenshot, where 1 unit = 1 px and widths were 218-316 px. Ports sit on the left and right side of a field row. Also group frame insets, group boxes, diagram bounds and the segment predicates, all on one 1 px tolerance. |
| `src/routing` | `libavoid-js` orthogonal routing. Every table is an obstacle; every referenced field gets a non-exclusive left and right pin, and libavoid picks the side per route. Nudging is on except `nudgeOrthogonalSegmentsConnectedToShapes`, which slides endpoints off their rows. If a connector has no valid route (tables closer than twice the buffer), routing retries with a smaller buffer, then falls back to a Manhattan route. Also has a cheap Manhattan router for the estimate stage. |
| `src/metrics` | `evaluateLayout` routes a layout, computes the metrics and scores them; every variant and both optimizer stages go through it. Hard: table overlaps, edges through a table interior, pairs of edges sharing a collinear segment (except a common tail into the same endpoint), edge ends off their field row. Soft: crossings, bends, length, bounding area and aspect ratio, foreign tables inside a group box, overlapping group boxes. Weights live in one object in `src/metrics/score.ts`. |
| `src/render` | Static SVG (crow's-foot markers, TableGroup areas, edges with rounded bends; the SVG scales to fit its viewport) and the HTML pages. Metrics use the raw polylines. |
| `src/engines` | ELK layered with TableGroups as compound nodes and fixed field ports; ELK stress per group plus lifted inter-group edges, then SPOrE overlap removal. Used as bench baselines and as optimizer start points. |
| `src/baselines` | Hand layout from `.dbdiagram`; HOLA through `tools/hola`. |
| `src/random` | Seeded RNG and string hash, shared by the optimizer and the blind-label shuffle. |
| `src/optimizer` | Column layout optimizer, see below. |
| `src/stability` | Schema edits (add table, add ref, rename field, delete field) and the re-layout scenarios. |
| `src/bench`, `src/cli.ts` | Bench runner and CLI. |

All variants are routed by the same libavoid setup and scored by the same metrics. The `hand` variant uses dbdiagram's table positions only: its routes come from libavoid, not from dbdiagram.

### Optimizer

- **State.** Every TableGroup is one contiguous block, and every ungrouped table is a block of its own. Blocks stack in macro columns. Inside a block, tables stack in columns. Tables and blocks carry a top offset in whole rows (0-8 for tables, 0-10 for blocks), which lets the search line up rows across columns. By construction, group boxes never overlap and never contain foreign tables.
- **Start points.** ELK layered and ELK stress positions read back into column state, plus a BFS-ordered group grid.
- **Search.** Simulated annealing per start point with seeded moves: move a table to another column or position in its block, swap tables, move or swap blocks, shift a table or block by a row, mirror a block's columns. 500 iterations per table, clamped to 4k-10k per start.
- **Two-stage scoring.** Most iterations use the cheap estimate: Manhattan routes without obstacle avoidance, scored with the same metrics. Table hits are priced as detours there, not as hard violations. The 8 best structurally distinct candidates are then routed with libavoid and fully scored, and the best one gets a short libavoid-scored hill-climb: 12k routed edges of budget, 100-400 evaluations.
- **Stability.** With `--prev`, the previous layout is read back into column state, new tables join their group block or the macro column of their most connected neighbour, and the score adds a displacement penalty (per moved table plus per distance). Annealing runs at a tenth of the usual temperature. Displacement is reported after median alignment, so a pure pan does not count. The bench compares it with a fresh re-layout of the edited schema under the same seed, and reports the displacement between seed and seed + 1 on the unedited schema as the seed noise.
- **Determinism.** A fixed seed gives identical positions, routes and scores; a test pins this.

## Development

Tools come from `mise.toml` and checks from the `hk-config` preset in `hk.pkl`. Lint and format with `oxlint` and `oxfmt`, types with `bun run typecheck`, tests with `bun test`. Internal imports go through the `#src/*` subpath imports in `package.json`.

`tools/hola/build.sh` downloads adaptagrams at a pinned commit into `.cache/hola`, compiles libvpsc, libcola, libavoid, libtopology and libdialect with clang++ (no autotools), and links `tools/hola/hola-cli.cpp`. The driver reads `N <id> <w> <h>` and `E <a> <b>` lines on stdin and writes `<id> <cx> <cy>` per node. It lays out each connected component with HOLA and packs the components in rows.
