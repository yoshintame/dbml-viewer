import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { Avoid } from 'libavoid-js'

import { layoutWithElkLayered, layoutWithElkStress } from '#src/baselines/elk'
import { getHandPositions } from '#src/baselines/hand'
import { layoutWithHola } from '#src/baselines/hola'
import type { Positions } from '#src/geometry/index'
import { toLayoutFile } from '#src/layout/index'
import {
  computeMetrics,
  type Metrics,
  type ScoreBreakdown,
  scoreMetrics,
} from '#src/metrics/index'
import { optimizeLayout } from '#src/optimizer/index'
import { createRandom, hashString } from '#src/optimizer/random'
import {
  renderComparisonPage,
  renderMarkdownTable,
  renderMetricsPage,
  renderSvg,
} from '#src/render/index'
import { type RoutedEdge, routeWithLibavoid } from '#src/routing/index'
import { parseDbml, type Schema } from '#src/schema/index'
import {
  runStabilityScenarios,
  type StabilityResult,
} from '#src/stability/index'

import { findFixtures, type Fixture } from './fixtures'

export enum Variant {
  Hand = 'hand',
  ElkLayered = 'elk-layered',
  ElkStress = 'elk-stress',
  Hola = 'hola',
  Optimizer = 'optimizer',
}

interface VariantResult {
  variant: Variant
  positions: Positions
  edges: RoutedEdge[]
  metrics: Metrics
  score: ScoreBreakdown
  runtimeMs: number
  routingMs: number[]
  note: string
}

interface SchemaResult {
  fixture: Fixture
  schema: Schema
  results: VariantResult[]
  labelByVariant: Map<Variant, string>
  stability: StabilityResult[] | undefined
}

export interface RunBenchInput {
  fixturesRoot: string
  outDir: string
  avoid: Avoid
  seed: number
  only: string[] | undefined
  holaPath: string | undefined
  stabilityFixtures: string[]
  iterationScale: number
}

export async function runBench(input: RunBenchInput) {
  const fixtures = (await findFixtures(input.fixturesRoot)).filter((fixture) =>
    input.only === undefined ? true : input.only.includes(fixture.name),
  )
  await rm(input.outDir, { recursive: true, force: true })
  await mkdir(input.outDir, { recursive: true })

  const schemaResults: SchemaResult[] = []
  for (const fixture of fixtures) {
    console.log({ fixture: fixture.name })
    const schemaResult = await runFixture({ ...input, fixture })
    await writeSchemaOutputs({ outDir: input.outDir, schemaResult })
    schemaResults.push(schemaResult)
  }

  await writeSummary({
    outDir: input.outDir,
    schemaResults,
    holaPath: input.holaPath,
  })
  return schemaResults
}

interface RunFixtureInput extends RunBenchInput {
  fixture: Fixture
}

async function runFixture({
  fixture,
  avoid,
  seed,
  holaPath,
  stabilityFixtures,
  iterationScale,
}: RunFixtureInput): Promise<SchemaResult> {
  const schema = parseDbml({
    name: fixture.name,
    source: await Bun.file(fixture.dbmlPath).text(),
  })
  const results: VariantResult[] = []

  async function addBaseline(
    variant: Variant,
    getPositions: () => Promise<Positions>,
    note = '',
  ) {
    const startedAt = performance.now()
    const positions = await getPositions()
    const routedAt = performance.now()
    const edges = routeWithLibavoid({ avoid, schema, positions })
    const finishedAt = performance.now()
    const metrics = computeMetrics({ schema, positions, edges })
    results.push({
      variant,
      positions,
      edges,
      metrics,
      score: scoreMetrics(metrics),
      runtimeMs: finishedAt - startedAt,
      routingMs: [finishedAt - routedAt],
      note,
    })
  }

  const { dbdiagramPath } = fixture
  if (dbdiagramPath !== undefined) {
    const dbdiagramSource = await Bun.file(dbdiagramPath).text()
    await addBaseline(
      Variant.Hand,
      () => Promise.resolve(getHandPositions({ schema, dbdiagramSource })),
      'routing by libavoid, not dbdiagram',
    )
  }
  await addBaseline(Variant.ElkLayered, () => layoutWithElkLayered(schema))
  await addBaseline(Variant.ElkStress, () => layoutWithElkStress(schema))
  if (holaPath !== undefined)
    await addBaseline(Variant.Hola, () =>
      layoutWithHola({ schema, binaryPath: holaPath }),
    )

  const optimized = await optimizeLayout({
    schema,
    avoid,
    seed,
    iterationScale,
  })
  results.push({
    variant: Variant.Optimizer,
    positions: optimized.positions,
    edges: optimized.edges,
    metrics: optimized.metrics,
    score: optimized.score,
    runtimeMs: optimized.stats.totalMs,
    routingMs: optimized.stats.routingMs,
    note: `${optimized.stats.cheapEvaluations} estimates, ${optimized.stats.fullEvaluations} libavoid evaluations`,
  })

  const stability = stabilityFixtures.includes(fixture.name)
    ? await runStabilityScenarios({ schema, avoid, seed, iterationScale })
    : undefined

  return {
    fixture,
    schema,
    results,
    labelByVariant: getShuffledLabels({ name: fixture.name, results }),
    stability,
  }
}

interface GetShuffledLabelsInput {
  name: string
  results: VariantResult[]
}

function getShuffledLabels({ name, results }: GetShuffledLabelsInput) {
  const random = createRandom(hashString(name))
  const variants = results.map((result) => result.variant)
  for (let index = variants.length - 1; index > 0; index -= 1) {
    const swapIndex = random.int(index + 1)
    const current = variants[index]
    const other = variants[swapIndex]
    if (current === undefined || other === undefined) continue
    variants[index] = other
    variants[swapIndex] = current
  }
  return new Map(
    variants.map((variant, index) => [
      variant,
      String.fromCodePoint(65 + index),
    ]),
  )
}

interface WriteSchemaOutputsInput {
  outDir: string
  schemaResult: SchemaResult
}

async function writeSchemaOutputs({
  outDir,
  schemaResult,
}: WriteSchemaOutputsInput) {
  const { fixture, schema, results, labelByVariant } = schemaResult
  const schemaDir = join(outDir, fixture.name)
  const panels = results
    .map((result) => ({
      result,
      label: labelByVariant.get(result.variant) ?? '?',
    }))
    .toSorted((a, b) => a.label.localeCompare(b.label))

  for (const { result, label } of panels) {
    await Bun.write(
      join(schemaDir, `${label}.svg`),
      renderSvg({ schema, positions: result.positions, edges: result.edges }),
    )
    await Bun.write(
      join(outDir, 'layouts', fixture.name, `${result.variant}.json`),
      `${JSON.stringify(toLayoutFile({ schema, positions: result.positions, edges: result.edges }), null, 2)}\n`,
    )
  }

  await Bun.write(
    join(schemaDir, 'index.html'),
    renderComparisonPage({
      schemaName: fixture.name,
      panels: panels.map(({ label }) => ({ label, svgFile: `${label}.svg` })),
    }),
  )
  await Bun.write(
    join(outDir, 'keys', `${fixture.name}.json`),
    `${JSON.stringify(Object.fromEntries(panels.map(({ result, label }) => [label, result.variant])), null, 2)}\n`,
  )
}

const metricColumns = [
  'overlaps',
  'through',
  'shared',
  'off-row',
  'crossings',
  'bends',
  'length',
  'area Mpx²',
  'aspect',
  'grp foreign',
  'grp overlap',
  'score',
  'runtime ms',
]

function getMetricCells({ metrics, score, runtimeMs }: VariantResult) {
  return [
    String(metrics.hard.tableOverlaps),
    String(metrics.hard.edgesThroughTables),
    String(metrics.hard.sharedSegments),
    String(metrics.hard.endpointsOffRow),
    String(metrics.soft.crossings),
    String(metrics.soft.bends),
    String(Math.round(metrics.soft.length)),
    (metrics.soft.area / 1e6).toFixed(2),
    metrics.soft.aspectRatio.toFixed(2),
    String(metrics.soft.groupForeignTables),
    String(metrics.soft.groupOverlaps),
    String(Math.round(score.total)),
    String(Math.round(runtimeMs)),
  ]
}

interface WriteSummaryInput {
  outDir: string
  schemaResults: SchemaResult[]
  holaPath: string | undefined
}

async function writeSummary({
  outDir,
  schemaResults,
  holaPath,
}: WriteSummaryInput) {
  const rows = schemaResults.flatMap(
    ({ fixture, schema, results, labelByVariant }) =>
      results.map((result) => ({
        schema: `${fixture.name} (${schema.tables.length}t/${schema.refs.length}r/${schema.groups.length}g)`,
        variant: result.variant,
        label: labelByVariant.get(result.variant) ?? '?',
        cells: getMetricCells(result),
      })),
  )

  const routingCalls = schemaResults.flatMap(({ schema, results }) =>
    results.flatMap((result) =>
      result.routingMs.map((ms) => ({ ms, refs: schema.refs.length })),
    ),
  )
  const totalRoutingMs = routingCalls.reduce((sum, call) => sum + call.ms, 0)
  const totalRoutes = routingCalls.reduce((sum, call) => sum + call.refs, 0)
  const routingNote = `libavoid: ${routingCalls.length} routing calls, mean ${(totalRoutingMs / Math.max(1, routingCalls.length)).toFixed(1)} ms per call, ${(totalRoutingMs / Math.max(1, totalRoutes)).toFixed(3)} ms per route.`
  const holaNote =
    holaPath === undefined
      ? 'HOLA: not available (no binary configured).'
      : `HOLA binary: ${holaPath}`
  const notes = [
    'Hard metrics (target 0): overlaps, through (edge segment inside a table), shared (pairs of edges with collinear overlap not at a common endpoint), off-row (edge ends not on their field row).',
    'Score: weighted sum, lower is better (weights in src/metrics/score.ts). Runtime: layout plus libavoid routing.',
    routingNote,
    holaNote,
  ]

  await Bun.write(
    join(outDir, 'metrics.html'),
    renderMetricsPage({
      title: 'Layout metrics',
      columns: metricColumns,
      rows,
      notes,
    }),
  )

  const markdownRows = rows.map((row) => [
    row.schema,
    row.variant,
    row.label,
    ...row.cells,
  ])
  const routingBySchema = schemaResults.map(({ fixture, schema, results }) => {
    const calls = results.flatMap((result) => result.routingMs)
    const mean =
      calls.reduce((sum, ms) => sum + ms, 0) / Math.max(1, calls.length)
    return [
      fixture.name,
      String(schema.refs.length),
      String(calls.length),
      mean.toFixed(1),
      (mean / Math.max(1, schema.refs.length)).toFixed(3),
    ]
  })
  const stabilityRows = schemaResults.flatMap(({ fixture, stability }) =>
    (stability ?? []).map((result) => [
      fixture.name,
      result.edit,
      String(result.withPrevious.movedTables),
      result.withPrevious.meanDistance.toFixed(0),
      result.withPrevious.maxDistance.toFixed(0),
      String(Math.round(result.scoreWithPrevious)),
      String(result.fresh.movedTables),
      result.fresh.meanDistance.toFixed(0),
      result.fresh.maxDistance.toFixed(0),
      String(Math.round(result.scoreFresh)),
    ]),
  )

  const markdown = [
    '# Layout metrics',
    '',
    ...notes.map((note) => `- ${note}`),
    '',
    renderMarkdownTable({
      columns: ['schema', 'variant', 'label', ...metricColumns],
      rows: markdownRows,
    }),
    '',
    '## libavoid routing time',
    '',
    renderMarkdownTable({
      columns: ['schema', 'refs', 'calls', 'ms per call', 'ms per route'],
      rows: routingBySchema,
    }),
    '',
    '## Stability (displacement of pre-existing tables, px after median alignment)',
    '',
    stabilityRows.length === 0
      ? 'No stability scenarios were run.'
      : renderMarkdownTable({
          columns: [
            'schema',
            'edit',
            'moved (prev)',
            'mean (prev)',
            'max (prev)',
            'score (prev)',
            'moved (fresh)',
            'mean (fresh)',
            'max (fresh)',
            'score (fresh)',
          ],
          rows: stabilityRows,
        }),
    '',
  ].join('\n')
  await Bun.write(join(outDir, 'metrics.md'), markdown)
  await Bun.write(
    join(outDir, 'metrics.json'),
    `${JSON.stringify(
      schemaResults.map(({ fixture, results, stability }) => ({
        schema: fixture.name,
        variants: results.map((result) => ({
          variant: result.variant,
          hard: result.metrics.hard,
          soft: result.metrics.soft,
          score: result.score,
          runtimeMs: result.runtimeMs,
          routingMs: result.routingMs,
          note: result.note,
        })),
        stability: stability?.map((result) => ({
          edit: result.edit,
          withPrevious: {
            ...result.withPrevious,
            distanceByTable: Object.fromEntries(
              result.withPrevious.distanceByTable,
            ),
          },
          fresh: {
            ...result.fresh,
            distanceByTable: Object.fromEntries(result.fresh.distanceByTable),
          },
          scoreWithPrevious: result.scoreWithPrevious,
          scoreFresh: result.scoreFresh,
        })),
      })),
      null,
      2,
    )}\n`,
  )

  await Bun.write(
    join(outDir, 'keys.md'),
    [
      '# Comparison keys (open after judging)',
      '',
      ...schemaResults.flatMap(({ fixture, labelByVariant }) => [
        `## ${fixture.name}`,
        '',
        ...[...labelByVariant]
          .toSorted(([, a], [, b]) => a.localeCompare(b))
          .map(([variant, label]) => `- ${label}: ${variant}`),
        '',
      ]),
    ].join('\n'),
  )

  await Bun.write(
    join(outDir, 'index.html'),
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Layout comparison</title></head>
<body style="font-family: -apple-system, Segoe UI, Helvetica, Arial, sans-serif; margin: 24px">
<h1>Blind layout comparison</h1>
<ul>
${schemaResults.map(({ fixture, schema }) => `<li><a href="${fixture.name}/index.html">${fixture.name}</a> (${schema.tables.length} tables, ${schema.refs.length} refs)</li>`).join('\n')}
</ul>
<p>Metrics and keys are in separate files: metrics.html, keys.md.</p>
</body></html>
`,
  )
}
