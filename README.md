# dbml-viewer

Prototype: deterministic ER-diagram layout for DBML schemas, evaluated against hand layouts made in dbdiagram.io. It answers one question before a custom DBML viewer is built: can an optimizer place tables at least as well as a person does by hand?

The prototype has no UI beyond static output: SVGs, a full-screen viewer page with tooltips, blind comparison pages and metric tables.

## Usage

```sh
mise install
bun install
bun run bench           # every fixture x every variant -> out/
bun run layout schema.dbml                       # lay out or patch schema.layout.json next to the schema
bun run layout schema.dbml --relayout            # full re-layout from scratch
bun run layout schema.dbml --layout-cache        # keep the layout file in ~/.cache/dbml-viewer instead
bun run layout schema.dbml -o schema.diagram.json --svg schema.svg   # also write the routed diagram JSON and an SVG
bun run layout schema.dbml --html schema.html    # also write the viewer page: zoom, pan and tooltips with notes
bun run test
bun run typecheck
```

`bench` options: `--only a,b` limits fixtures, `--stability a,b` chooses the fixtures that get the edit scenarios (default `sakila,northwind`, the public fixtures with TableGroups; pass private fixtures here by name), `--scale 0.5` scales optimizer iterations, `--refine-passes 1` caps the refinement passes, `-o <dir>` writes somewhere other than `out/`. The directory is wiped first, so the bench refuses any directory outside `out/` that is neither new nor empty and has no `.dbml-viewer-bench` marker from an earlier bench run; "inside `out/`" is decided on real paths, so a symlink under `out/` that points elsewhere does not count. `--refine-passes` takes a whole number of 0 or more and also caps the stability scenarios.

Bench output, all under the gitignored `out/`:

| File | What |
| --- | --- |
| `out/index.html` | links to the per-schema comparison pages |
| `out/<schema>/index.html`, `out/<schema>/<A..E>.svg` | blind comparison: variants side by side in a seeded shuffled order, labelled A, B, C... |
| `out/<schema>/<A..E>.html` | full view of one label: the bench SVG in the viewer page shell (`renderViewerPage`, below) with the label and a link back |
| `out/<schema>/<A..E>.json` | diagram JSON of one label |
| `out/metrics.html`, `out/metrics.md`, `out/metrics.json` | metrics per schema x label (no variant names), libavoid timing, stability table |
| `out/keys.md`, `out/keys/<schema>.json` | which label is which variant, with runtime, routing calls and notes; open after judging |

The diagram JSON (bench labels, `layout -o`, profile runs) holds table rectangles, TableGroup boxes, the inferred auto-clusters with their members and boxes, and the routed polyline of every ref (`{ schema, tables[], groups[], clusters[{ id, name, groupId?, tableIds, x, y, width, height }], edges[{ refId, source, target, points[] }] }`). Only the `optimizer` variant has clusters. It is a development output; the layout file below is what `layout` keeps between runs.

### Layout file

`bun run layout schema.dbml` keeps `schema.layout.json` next to the schema, meant to be committed with it like dbdiagram's `.dbdiagram`. With `--layout-cache` the file lives in `$XDG_CACHE_HOME/dbml-viewer` (default `~/.cache/dbml-viewer`) under a hash of the absolute schema path instead. The layout module owns this policy: `layoutDbmlFile` takes the schema path as an `AbsolutePath` (made by `resolveSchemaPath` from the working directory the composition root passes in) and the cache directory, derives the layout path itself and returns it with the outcome, so every caller gets the same file for the same schema. The file is a versioned document without routes, which are recomputed on every run:

```json
{
  "version": 1,
  "schema": "sakila",
  "fingerprint": "d93488c9e68aa070",
  "engine": { "layout": 1, "sizing": 1 },
  "seed": 1,
  "tables": {
    "actor": { "x": 24, "y": 60, "width": 292, "height": 160, "group": "catalog", "fieldsHash": "a04ffab2e0f2d80a" }
  },
  "groups": { "catalog": { "x": 0, "y": 0, "width": 1244, "height": 764 } },
  "clusters": [],
  "refs": [
    { "source": { "table": "address", "field": "city_id" }, "target": { "table": "city", "field": "city_id" } }
  ]
}
```

An auto-cluster entry (Chinook) looks like `{ "id": "auto-477fea4b280a", "name": "Customer", "tables": ["Customer", "Employee", "Invoice", "InvoiceLine"], "x": 0, "y": 160, "width": 716, "height": 954 }`, with `"group"` when the cluster splits a TableGroup.

Tables, groups and clusters are keyed by name and sorted, so the file diffs well; tables and groups are read into `Map`s, so a table or group named `constructor` or `__proto__` is just a name. `fingerprint` hashes a normalized slice of the schema: the tables sorted by name with their TableGroup, field names and types, the refs (each stored as its source and target table and field, so dotted names stay unambiguous, sorted) and the engine and sizing versions. Notes, comments, colors, indexes and project settings are not in it. `fieldsHash` hashes a table's fields, so a deleted table can be recognized under a new name. Auto-cluster ids are derived from the group and the members at the time the cluster was inferred and stay pinned afterwards: re-inferring clusters after an added table would move other tables (18 on WideWorldImporters in the prototype).

Every run parses the schema and then:

- **No layout file, or `--relayout`:** full layout from scratch (`layoutSchema`), then the file is written.
- **Fingerprint matches:** positions are taken as they are, only the routes are computed; the file is not written, so a note edit leaves it byte-identical.
- **Fingerprint differs:** a pure planner (`planLayoutUpdate`, `model/saved/plan.ts`) diffs the parsed schema against the saved tables into a plan of steps. One pure fold (`applyLayoutStep`) applies the steps to the saved rectangles, the pinned clusters and the set of tables to insert, ordered by phase whatever order they come in: group renames, renames, removals, inserts and regroups first, then the resizes, each resolved against the rectangles left by the steps before it, then the reroute. The planner runs it to resolve the resize moves, and the operation takes the positions, clusters and tables to insert from its result:
  - `rename-group`: a TableGroup that is gone and a new one with exactly the same tables (after the table renames) are one renamed group: its tables keep their positions and are not regrouped, and its pinned auto-clusters move to the new name and keep their ids;
  - `keep`: nothing changes;
  - `insert`: a new table gets a spot by pinned insertion (below);
  - `remove`: the table is dropped and its hole stays; only `--relayout` compacts;
  - `rename`: a deleted and a new table with the same fields and the same refs keep the old position. Renames are matched in rounds, so related tables renamed together (moved to another schema, say) are found too: a ref to a table that is itself still unmatched counts as a placeholder, a signature shared by exactly one deleted and one new table is a rename, the found renames are substituted into the remaining signatures and the next round runs until nothing more matches; a signature with several candidates on either side is no rename. A rename whose refs do not agree once all renames are applied is dropped again;
  - `regroup`: a table that moved to another TableGroup is re-inserted by pinned insertion into the new group;
  - `resize`: a table whose size changed stays at its top-left corner when it still keeps a 48 px horizontal gap (twice the stub length) and a 24 px vertical gap (twice the libavoid buffer) to every other table and enters no foreign frame; otherwise, if it grew taller, the tables below it in the same column and frame shift down by the growth (`shift-tail`), and if that is not free either, only that table is re-placed by pinned insertion;
  - `reroute`: the refs changed; routes are recomputed anyway, so nothing moves.

  Existing tables keep their exact x/y except the tail of a column that a `shift-tail` step moves; tests pin this. If more than a third of the tables (inserted, removed, regrouped or resized, out of the larger of the old and new table counts) changed, nothing is patched: `layout` prints a hint to run `--relayout` and exits with 3. A layout file of another version or an unreadable one is reported the same way and never overwritten silently. Applying a plan and planning again on the same schema gives only `keep` steps.

  The layout file is written to a temporary file in its folder and renamed over the old one, so a killed run leaves the old file whole. A layout path that is a symbolic link (dangling or not) or anything but a regular file is neither read nor written, also not with `--relayout`, so a committed `schema.layout.json` symlink cannot make `layout` overwrite the file it points to: `layout` names the path and exits with 4.

- The output names the outcome (`unchanged`, `patched` with step counts, `laid out from scratch` with the reason), the layout file, the time, the score, the hard violations and the crossings. `-o` writes the routed diagram JSON, `--svg` the SVG and `--html` the viewer page; these three are written in place, so they may be symlinks, `/dev/stdout` or a pipe.

Pinned insertion (`model/pinned`, `operations/insert-pinned.ts`) takes the positions of the placed tables as they are and only looks for spots for the inserted table: next to its most connected neighbours and the nearest tables of its TableGroup or pinned auto-cluster, and at the edges of that frame, each slid to the nearest spot that keeps the table spacing and stays out of foreign group and cluster boxes. A new table joins no auto-cluster. The candidates are cheap-scored with Manhattan routes, the best 8 are routed with libavoid and fully scored in the worker pool, and the best one wins; the operation fails if any placed table moved.

libavoid-js sometimes aborts inside `processTransaction` with "Out of bounds memory access" (WideWorldImporters, seed 7, nudged routing during the search), and an aborted WASM instance refuses every later call. The router catches the abort per pass: a crashed nudged pass keeps the bundled routes, a crashed bundled pass falls back to Manhattan routes, and the aborted instance is not called again. All full routing of `layout`, including the final nudged pass, runs in the worker pool: a worker reports the crashed passes with its result, the pool retires it, starts a fresh worker and retries the request with those passes skipped, so only the crashed evaluation falls back. A worker that dies outright gets its request retried on a fresh worker and rejected after 4 attempts instead of leaving it pending.

Bench variants: `hand` (when a `.dbdiagram` exists), `elk-layered`, `elk-stress`, `optimizer` (with auto-clusters) and `optimizer-flat` (without). Variant names appear only in the keys files.

### Profiling

```sh
bun run profile sakila wide-world-importers magento   # phase breakdown per fixture -> out/profile/report.<tag>.md
bun run profile report                                 # one report (with a scaling table) over every profile JSON of the tag
bun run profile adventure-works --cpu-prof --seeds 1   # inline run under Bun's sampling profiler -> out/profile/cpu.<name>.<tag>.md
bun run profile incremental magento --base out/profile/magento.s1-k5-workers.layout.json --skip-prev
bun run profile scene magento --base out/profile/magento.s1-k5-workers.layout.json   # libavoid WASM vs native on one layout
bun run profile forem --no-final-nudge --refine-prefilter 0                             # engine tunings off, see below
bun run profile router-options forem --base out/profile/forem.s1-k5-workers.layout.json # cost and quality of each libavoid option on one layout
bun run profile router-session forem --base out/profile/forem.s1-k5-workers.layout.json # one kept-alive Router with moveShape vs fresh routing
bun run profile hierarchical magento --seeds 1                                          # rough hierarchical first build: groups separately, then packed
```

`profile` runs every fixture in its own child process with the probes of `src/shared/probe` on: `performance.now` spans (calls, total, max) and counters, recorded around parsing, auto-clusters, ELK start points, annealing (cheap evaluations split into realizing the state, Manhattan routes and metrics), top-K full scoring, polish, refinement, full evaluations, each libavoid pass and router stage, each metric and the worker pool (worker compute, transfer, request and response bytes). Workers send their spans back with each result, so CPU rows are summed over threads while wall rows are main-thread time. The probes are off unless the profiler turns them on and do not change results (a test pins this). Options: `--scale`, `--seeds`, `--seed`, `--inline` (no worker pool), `--flat` (no auto-clusters), `--out`, and two engine tunings that are on by default (`defaultOptimizerTuning` in `src/features/layout/model/optimizer/config.ts`, overridden by the `tuning` input of `layoutSchema`): final-only nudging (`--no-final-nudge` turns it off) routes every search evaluation with the bundled pass only, so overlaps between unrelated edges stay in the score as shared-segment violations, and runs the nudged re-route fallback once on the final layout; `--refine-prefilter N` (default 5, 0 turns it off) cheap-scores every refinement candidate of a table or block and fully scores only the best N. The run tag names only tunings that differ from the defaults (`no-fn`, `pf<N>`). Each run also writes `<name>.<tag>.json`, the layout JSON and its SVG. `tools/profile-seeds/run.sh <fixture> <first> <last> <variant...>` repeats a profile run over a range of base seeds per tuning variant (`base` with both tunings off, `fn`, `pf<N>`, `fn-pf<N>`) into `out/seeds/`, and `bun run tools/profile-seeds/analyze.ts out/seeds [fixture...]` prints per-variant score, crossings and time statistics with the paired change against `base` on the same seed, an exact Wilcoxon signed-rank and a sign test.

`incremental` adds one table with one ref to the most referenced table and compares the pinned insertion of the layout module with the stability-mode re-layout (`previous` positions, see Stability below) and a fresh layout of the edited schema (`--skip-prev` runs the insertion only). The insertion takes the base positions as they are and never re-realizes them, so every existing table keeps its exact position: the run fails if any of them moves. Its own group box (and its cluster box) may grow, but only where the grown box covers no further foreign table or box; when re-inferred clusters give the new table a cluster whose box cannot grow that way, only the cluster check is dropped and the report says so; when its own group is boxed in with no free spot inside, the group check is dropped as a last resort and the report says that too. Every candidate layout is routed with libavoid and fully scored, and the best one wins; with the auto-clusters of the unedited schema pinned or re-inferred, with and without a cheap-score prefilter, in workers and single-threaded. The guarantee covers table positions only: routes of existing edges, frame boxes and the score can still change. `scene` dumps the routing scene of a layout (`S` shapes, `I` pins, `C` connectors, `P` router parameters) and times one libavoid pass in libavoid-js against `tools/libavoid-bench/route-scene.cpp`, built natively from the pinned adaptagrams commit by `tools/libavoid-bench/build.sh`.

## Fixtures

- `fixtures/public/`: Sakila, Chinook, Northwind and WideWorldImporters as DBML, plus three large real schemas for profiling at target sizes: AdventureWorks (71 tables, 5 groups), Forem (136 tables, ungrouped) and a 26-module Magento 2 subset (255 tables, 26 groups); sources and licenses are in `fixtures/public/README.md`, converters in `tools/fixtures/`.
- `fixtures/private/` is gitignored. It holds work schemas; a `<name>.dbdiagram` next to `<name>.dbml` adds the hand layout from `defaultView.tablePositions` as the `hand` variant.

## Parsed DBML

The schema model reads this subset of DBML; everything else (enums, indexes, checks, `DiagramView`, `Project` settings, sticky notes) is ignored:

- tables with their schema (`schema.table` unless `public`), `headercolor` and `Note`;
- fields with name, type name, `pk`, `not null`, `unique`, `increment`, `default` and `note`. The default is kept as DBML-like text: strings in single quotes (`'active'`), expressions in backticks (`` `now()` ``), numbers, booleans and `null` bare;
- refs, inline or standalone, with their cardinality; a composite ref keeps only its first field.;
- TableGroups with their tables, `color` and `note`.

Notes are plain text, multi-line allowed: they are kept as the parser returns them (a triple-quoted note loses its common indentation), only trimmed, and an empty note counts as none. Notes, flags and defaults change neither the fingerprint nor table sizes nor any layout result; only names and types size a table.

## Viewer page and tooltips

`renderSchemaPage` (`src/features/render/model/viewer-page.ts`) is a pure function from a laid-out schema, its positions, the routed edges and a title to one self-contained HTML string, without file access, so a server can serve it as it is; `layout --html` writes it through the `savePage` operation. It renders the SVG and wraps it in `renderViewerPage({ title, svg, label, backHref? })`, the page shell the bench variant pages use too; the shell escapes the label and the link itself and owns the instruction text. The page shows the SVG fitted to the window: scroll to zoom around the cursor, drag to pan, double-click to fit.

The SVG carries the details of every element itself, so a standalone SVG shows them as native tooltips and the page needs no second data source:

- each table header is a `<g class="table-header" data-kind="table" data-table data-name [data-note]>`, each field row a `<g class="field" data-kind="field" data-table data-name data-type [data-flags] [data-note]>` with an invisible row rectangle as its hover area, and each TableGroup label band a `<g class="group-label" data-kind="group" data-group data-name [data-note]>`;
- `data-flags` lists the field flags one per line in this order: `PK`, `FK → table.field`, `not null`, `unique`, `default <value>`, `increment`. A field is a foreign key when it is the many end of a ref, or the first endpoint of a one-to-one or many-to-many ref; this rule lives in the schema module (`getForeignKeyDirection`, `getForeignKeyTargetsByField`), the render module only formats it;
- each of these groups starts with a `<title>` (name and type, the flags joined by ` · `, the note);
- an element with a note gets a small corner triangle (`note-marker`): white on the table header, in the header colour on a field row, grey on the group label band.

On the page a script removes those `<title>`s and shows an HTML tooltip instead: the kind (or the table of a field), the name and type, the flags as chips and the note with its line breaks, wrapped at 380 px. It follows the cursor, flips to stay inside the window, hides while dragging and is updated after a wheel zoom. The tooltip is built with `textContent` only, never as HTML.

All user text (names, types, notes, defaults, colours) is escaped for XML text and attributes (`escape.ts`): `& < > " '` become entities, line breaks and tabs in attributes become character references so a standalone SVG keeps them, and characters XML cannot hold are dropped, so the SVG stays well-formed and the page holds no user markup. The bench pages use the same two escapers.

## How it works

The code is split by subdomain and, inside each, by role: `model/` holds pure types and rules, `operations/` the operations that reach the outside world only through ports, and `index.ts` is the only public entry of a module. Ports live in `src/ports.ts`, driven adapters in `src/adapters/`, and every runtime has its own folder with an entry point (`main.ts`), a composition root (`root.ts`, the only place that builds adapters and may read `process.env`) and thin driving code. `oxlint.config.ts` enforces these boundaries and `tests/boundaries.test.ts` runs that config on probe files to show that it does.

| Path | Role |
| --- | --- |
| `src/features/schema` | Model. `@dbml/core` -> tables, fields, refs (first field of composite FKs), TableGroups. Non-`public` tables are `schema.table`. `Schema.clusters` carries inferred sub-clusters (empty after parsing). See Parsed DBML above for what is read. |
| `src/features/layout` | Layout of one schema: the model below and its operations. `layoutSchema` (`operations/layout-schema.ts`) infers auto-clusters, gets ELK start layouts through `StartLayouts` (or reads `previous` positions back), runs the seeds and the refinement through `EvaluationPool` (a single seed always on the in-process pool of `createInlinePool`, `operations/inline-pool.ts`) and routes the final layout in the pool. `layoutDbmlFile` (`operations/layout-dbml-file.ts`) is the `layout` operation: it reads the schema (named after its file) and its layout file through the `DiagramStore` port, lays out from scratch, routes an unchanged layout or applies the patch plan with `insertPinned` (`operations/insert-pinned.ts`), and writes the layout file; see Layout file above. `readDiagramPositions` and `saveDiagram` (`operations/diagram-file.ts`) read and write the diagram JSON. |
| `src/features/layout/model/analysis` | Schema-derived structure. Affinities: a leaf table (one neighbour) to that neighbour, a junction table (2+ parents, at least half of its fields FKs) to each parent, name-prefix pairs (`Playlist`/`PlaylistTrack`, `film`/`film_actor`), and connected pairs sharing a schema or a leading name token. Auto-clusters: a TableGroup, or the ungrouped tables, with 9+ tables is split by greedy modularity merging on FK plus affinity weights into communities of at most 8 tables; a community under 3 tables then joins the community it is most strongly connected to if the result stays within 8 tables, or within 10 when it is a single table (`leafOverflow`), so a cluster has at most 10 tables; a set that ends up with fewer than two clusters of 2+ tables (one cluster covering the whole set, or one cluster plus loose tables) gets no clusters; ties break by table order, so the result is deterministic. A cluster is named by the common name prefix of its members or its best-connected table. Explicit groups are never crossed. |
| `src/features/layout/model/geometry` | Table = rectangle: header 32 px, one 32 px row per field, width estimated from content (min 200, max 400). Calibrated on a dbdiagram screenshot, where 1 unit = 1 px and widths were 218-316 px. Ports sit on the left and right side of a field row. Also group frame insets, group boxes, diagram bounds and the segment predicates, all on one 1 px tolerance. |
| `src/features/layout/model/routing` | The routing model: routed edges, route options, the libavoid parameters, the shared-segment check, polyline simplification and the cheap Manhattan router for the estimate stage, whose routes keep the same 24 px stub where both ends leave on one side. |
| `src/features/layout/model/metrics` | `evaluateLayout` routes a layout, computes the metrics and scores them; every variant and both optimizer stages go through it. Hard: table overlaps, edges through a table interior, pairs of edges sharing a collinear segment without a common port (edges from one port may overlap anywhere along their trunk), edge ends off their field row. Soft: crossings (distinct crossing points, so crossing a bundled trunk counts once), bends, length, bounding area and aspect ratio, foreign tables inside a group box, overlapping group boxes, and affinity: the sum of affinity weight times grid distance in cells (1 + horizontal gap / 380 px + vertical gap / 200 px), zero when the pair are neighbours in one column (overlapping x, gap up to 120 px) or one row (half of the shorter height in common, gap up to 260 px) with no table between them. Weights live in one object in `metrics/score.ts`. |
| `src/features/layout/model/optimizer` | Column layout optimizer, see below. Pure: routing comes in as a function, and the seed and evaluation jobs run the same inline or in a worker. |
| `src/features/layout/model/saved` | The layout file: its zod contract and versions (`format.ts`), the schema fingerprint and the sorted refs (`fingerprint.ts`), building it from a laid-out schema with content-derived cluster ids (`build.ts`), the absolute schema path and the layout path next to the schema or in the cache (`path.ts`), the patch plan (`plan.ts`) and the resize resolution (`resize.ts`). |
| `src/features/layout/model/pinned` | Pinned insertion: candidate spots for a table among pinned ones, the cheap-score shortlist and the pick of the best routed score. |
| `src/features/layout/model/diagram-file.ts` | The diagram JSON contract. |
| `src/features/render` | Model. Static SVG (crow's-foot markers, TableGroup areas, dashed auto-cluster areas labelled `auto: <name>`, edges with rounded bends, tooltip data and note markers, and line jumps: where a horizontal segment of one edge crosses a vertical segment of another at a right angle, the horizontal one gets a 5 px semicircular hop over it, except between edges with a common port and within 19 px (bend radius plus two hop radii) of a bend or segment end of either segment, and hops closer than three radii merge into one wider hop (`model/bridges.ts`); junction dots: where edges with a common port split, walked from that port, a 3.2 px dot marks the point where the lines visually separate (the split point moved back by the bend radius of the edge that turns), one dot per distinct point and none at the port itself (`model/junctions.ts`), so a dot means connected and a hop means not connected; the SVG scales to fit its viewport), the viewer page and the bench HTML pages; see Viewer page and tooltips. Metrics use the raw polylines. The `saveSvg` and `savePage` operations write the SVG and the viewer page of a laid-out schema through `DiagramStore`. |
| `src/features/bench` | The bench: variants, the hand layout from `.dbdiagram` and the schema edits of the stability scenarios (add table, add ref, rename field, delete field; `model/edits.ts`) in `model/`; the bench run, fixture lookup and loading (`findFixture`, `loadFixtureSchema`), output directory guard, reports and the stability scenarios in `operations/`. |
| `src/features/profile` | The `profile` tool: phase and CPU profile reports, and the run tag in `model/`; the profiled fixture run, the run of every fixture in a child process with the report over their profiles (`runProfiles`, `reportProfiles`), the incremental-insertion comparison (over the pinned insertion of the layout module) and the hierarchical estimate in `operations/`. |
| `src/ports.ts` | `EdgeRouter` (route the refs of a layout), `StartLayouts` (ELK layered and stress positions), `EvaluationPool` (run seed jobs and score batches of states or positions in parallel), `DiagramStore` (read a schema source, read and write the layout file and the diagram JSON, write an SVG and a viewer page) and `ProfileRuns` (run one profiled fixture in a child process, read and write its profile, CPU profile and reports in the profile output directory). |
| `src/adapters/libavoid` | `EdgeRouter` over `libavoid-js`: orthogonal routing. Every table is an obstacle widened by 12 px on its left and right sides (`routingConfig.stubLength` 24 minus the 12 px buffer); every referenced field gets a non-exclusive left and right pin on the widened boundary at its row, libavoid picks the side per route, and the straight stub from the table side to the pin is prepended to the route. So every edge leaves its field row horizontally for at least 24 px before its first bend or before it joins a trunk, enough for the 13 px crow's foot, and no other edge runs within 24 px of a table side, so crossings land outside the marker zone where a line jump fits. Nudging is on except `nudgeOrthogonalSegmentsConnectedToShapes`, which slides endpoints off their rows. Edges that share a port are bundled: routing first runs with `nudgeSharedPathsWithCommonEndPoint` off, so they share one trunk from the port and branch near their targets. In dense channels libavoid then also stops separating unrelated edges, so if any two edges without a common port overlap, the layout is routed again with that nudging on, and the routing with fewer such overlapping pairs wins (the bundled one on a tie). The switch is router-wide: libavoid has no per-connector or per-port setting for it and decides which paths share a common end from the route geometry inside its nudging pass, so bundling cannot be dropped only at the ports whose trunks cause the overlap. If a connector has no valid route (tables closer than twice the buffer, or closer than twice the stub length side by side), routing retries with the buffer and the widening halved together, then falls back to a Manhattan route. A WASM abort of a pass falls back as described in Layout file and is reported by `getCrashedPasses`; `skippedPasses` routes known crashing passes with the fallback directly. Besides the router it exports `buildRouter`, `readRoutes` (which attaches the stubs, so spike routes end at the table sides like the router's), `getObstacleRect` (the widened obstacle, also for `moveShape` in the router session spike), `applyRouterSettings` and `defaultRouterSettings` for the profile spikes. |
| `src/adapters/elk` | `StartLayouts` over `elkjs`. ELK layered with TableGroups as compound nodes and fixed field ports; ELK stress per group plus lifted inter-group edges, then SPOrE overlap removal. Used as bench baselines and as optimizer start points. |
| `src/adapters/worker-pool` | `EvaluationPool` over Bun workers running the worker entry whose URL the root passes in (`src/worker/main.ts`), with the request protocol and the probe hand-off. A worker whose router crashed or that died is retired and replaced, and its request retried (up to 4 attempts). |
| `src/adapters/fs` | `DiagramStore` over the file system: a missing layout file is reported as missing, a malformed one as invalid with the zod message, and a layout path that `lstat` shows as a symbolic link or not a regular file as unsafe, on read and on write; the diagram JSON is validated on read; the layout file is written through a temporary file in the same folder (exclusive create) renamed over the target, creating missing folders. The diagram JSON (indented), the SVG and the viewer page are written in place, so they follow a symlink and can go to `/dev/stdout`, a pipe or a FIFO. |
| `src/adapters/profile-runs` | `ProfileRuns` over the profile output directory and a child process of the profile entry whose URL the root passes in: `<name>.<tag>.json` profiles, `cpu/<name>.<tag>.cpuprofile` CPU profiles, `cpu.<name>.<tag>.md` summaries and `<report>.md` reports. |
| `src/cli` | Runtime of `bun run layout` and `bun run bench`. Its root picks the layout cache directory from `XDG_CACHE_HOME` and passes the working directory that relative schema paths resolve against. |
| `src/profile-cli` | Runtime of `bun run profile`. `spikes/` holds the profile spikes that talk to libavoid directly: option audit, router session, routing-scene dump and the WASM vs native timing; the timed WASM router uses the adapter's settings. |
| `src/worker` | Runtime of one pool worker: its root builds its own libavoid router. |
| `src/shared` | Code without domain: opt-in timing probes threaded through the pipeline (`probe`) and the seeded RNG and string hash (`random`). |

All variants are routed by the same libavoid setup and scored by the same metrics. The `hand` variant uses dbdiagram's table positions only: its routes come from libavoid, not from dbdiagram.

### Optimizer

- **State.** Every TableGroup is one contiguous block, every auto-cluster is a block (nested inside its group's block when it has one), and every other table is a block of its own. Blocks stack in macro columns, at the top level and inside a group with clusters. Inside a block, tables stack in columns. Tables and blocks carry a top offset in rows (whole rows 0-8 for tables and 0-10 for blocks during annealing; refinement can leave fractional and larger table offsets), which lets tables of neighbouring columns share a row. By construction, group and cluster boxes never overlap and never contain foreign tables. `optimizerConfig.autoClusters` (or `autoClusters: false`) turns clusters off.
- **Start points.** ELK layered and ELK stress positions read back into column state with offsets snapped to whole rows (at most 24), plus a BFS-ordered group grid.
- **Search.** Simulated annealing per start point with seeded moves: move a table to another column or position in its block, swap tables, move or swap blocks within one level, shift a table or block by a row, mirror a block. 500 iterations per table, clamped to 4k-10k per start.
- **Two-stage scoring.** Most iterations use the cheap estimate: Manhattan routes without obstacle avoidance, scored with the same metrics. Table hits are priced as detours there, not as hard violations. The 8 best structurally distinct candidates are then routed with libavoid and fully scored, and the best one gets a short libavoid-scored hill-climb: 12k routed edges of budget, 100-400 evaluations. During the search libavoid runs the bundled pass only; the nudged re-route fallback runs once on the final layout.
- **Seeds.** The whole search (annealing, full-score pick, polish) runs for 5 seeds (`seedCount`, seeds `seed * 5 + 0..4`) in a pool of Bun workers; the best full score wins, ties go to the lower seed. On the inline pool (`createInlinePool`) the same seeds run in-process with the same result.
- **Refinement.** The winner gets fully scored local moves until a pass finds nothing or after 3 passes: every table at every slot of its own and the neighbouring columns of its block, adjacent swaps, and every block at every slot of its own and neighbouring macro columns or as a new macro column. A reinsertion keeps the other tables of its column at the same pixel position: the next table gets the vacated height (table, its 40 px gap and its own offset) added to its top offset, uncapped and fractional where needed, and an inserted table first uses up the offset of the table it lands above. Tables elsewhere can still move when the change widens or empties a column or changes the height of the block. Candidates of a table or block are cheap-scored first and only the best 5 are fully scored, in the worker pool in fixed batches.
- **Stability.** With `previous` positions (the bench stability scenarios and the profile `incremental` comparison; the `layout` command patches its layout file instead), the previous layout is read back into column state with exact offsets, so it realizes to the same positions, new tables join their group block or the macro column of their most connected neighbour, and the score adds a displacement penalty (per moved table plus per distance). Annealing runs at a tenth of the usual temperature. Displacement is reported after median alignment, so a pure pan does not count. The bench compares it with a fresh re-layout of the edited schema under the same seed, and reports the displacement between seed and seed + 1 on the unedited schema as the seed noise.
- **Determinism.** A fixed seed gives identical positions, routes and scores, with workers or inline; tests pin this.

## Development

Tools come from `mise.toml` and checks from the `hk-config` preset in `hk.pkl`. Lint and format with `oxlint` and `oxfmt`, types with `bun run typecheck`, tests with `bun test`. Imports across folders go through the `#src/*` subpath imports in `package.json` and reach another module only through its `index.ts`; `model/` and `operations/` never import the `index.ts` of their own module, which re-exports the operations. A new subdomain module goes under `src/features/` and a new runtime gets its own folder with `main.ts` and `root.ts`; both are listed in `oxlint.config.ts` (`featureModules`, `runtimes`), and the boundary test fails until they are.

`tools/libavoid-bench/build.sh` downloads adaptagrams at a pinned commit into `.cache/libavoid`, compiles libavoid with clang++ (no autotools) and links `tools/libavoid-bench/route-scene.cpp`.
