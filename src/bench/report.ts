import { join } from 'node:path'

import { toLayoutFile } from '#src/layout/index'
import type { EvaluatedLayout } from '#src/metrics/index'
import type { Displacement } from '#src/optimizer/index'
import {
  type PageTable,
  renderComparisonPage,
  renderIndexPage,
  renderMarkdownTable,
  renderMetricsPage,
  renderSvg,
  renderVariantPage,
} from '#src/render/index'

import type { SchemaResult } from './model'

interface MetricColumn {
  label: string
  format: (result: EvaluatedLayout) => string
}

const metricColumns: MetricColumn[] = [
  {
    label: 'overlaps',
    format: ({ metrics }) => String(metrics.hard.tableOverlaps),
  },
  {
    label: 'through',
    format: ({ metrics }) => String(metrics.hard.edgesThroughTables),
  },
  {
    label: 'shared',
    format: ({ metrics }) => String(metrics.hard.sharedSegments),
  },
  {
    label: 'off-row',
    format: ({ metrics }) => String(metrics.hard.endpointsOffRow),
  },
  {
    label: 'crossings',
    format: ({ metrics }) => String(metrics.soft.crossings),
  },
  { label: 'bends', format: ({ metrics }) => String(metrics.soft.bends) },
  {
    label: 'length',
    format: ({ metrics }) => String(Math.round(metrics.soft.length)),
  },
  {
    label: 'area Mpx²',
    format: ({ metrics }) => (metrics.soft.area / 1e6).toFixed(2),
  },
  {
    label: 'aspect',
    format: ({ metrics }) => metrics.soft.aspectRatio.toFixed(2),
  },
  {
    label: 'grp foreign',
    format: ({ metrics }) => String(metrics.soft.groupForeignTables),
  },
  {
    label: 'grp overlap',
    format: ({ metrics }) => String(metrics.soft.groupOverlaps),
  },
  {
    label: 'affinity',
    format: ({ metrics }) => metrics.soft.affinity.toFixed(1),
  },
  { label: 'score', format: ({ score }) => String(Math.round(score.total)) },
]

interface WriteSchemaOutputsInput {
  outDir: string
  schemaResult: SchemaResult
}

export async function writeSchemaOutputs({
  outDir,
  schemaResult,
}: WriteSchemaOutputsInput) {
  const { fixture, schema, labelled } = schemaResult
  const schemaDir = join(outDir, fixture.name)

  for (const { label, result } of labelled) {
    const variantSchema = { ...schema, clusters: result.clusters }
    const svg = renderSvg({
      schema: variantSchema,
      positions: result.positions,
      edges: result.edges,
    })
    await Bun.write(join(schemaDir, `${label}.svg`), svg)
    await Bun.write(
      join(schemaDir, `${label}.html`),
      renderVariantPage({ schemaName: fixture.name, label, svg }),
    )
    await Bun.write(
      join(schemaDir, `${label}.json`),
      `${JSON.stringify(toLayoutFile({ schema: variantSchema, positions: result.positions, edges: result.edges }), null, 2)}\n`,
    )
  }

  await Bun.write(
    join(schemaDir, 'index.html'),
    renderComparisonPage({
      schemaName: fixture.name,
      panels: labelled.map(({ label }) => ({
        label,
        svgFile: `${label}.svg`,
        viewFile: `${label}.html`,
      })),
    }),
  )
}

interface WriteMetricsReportInput {
  outDir: string
  schemaResults: SchemaResult[]
  holaPath: string | undefined
}

export async function writeMetricsReport({
  outDir,
  schemaResults,
  holaPath,
}: WriteMetricsReportInput) {
  const notes = getMetricsNotes({ schemaResults, holaPath })
  const tables = [
    getMetricsTable(schemaResults),
    getRoutingTable(schemaResults),
    getStabilityTable(schemaResults),
  ]

  await Bun.write(
    join(outDir, 'metrics.html'),
    renderMetricsPage({ title: 'Layout metrics', notes, tables }),
  )
  await Bun.write(
    join(outDir, 'metrics.md'),
    [
      '# Layout metrics',
      '',
      ...notes.map((note) => `- ${note}`),
      ...tables.flatMap(({ title, columns, rows }) => [
        '',
        `## ${title}`,
        '',
        rows.length === 0
          ? 'Nothing was measured.'
          : renderMarkdownTable({ columns, rows }),
      ]),
      '',
    ].join('\n'),
  )
  await Bun.write(
    join(outDir, 'metrics.json'),
    `${JSON.stringify(getMetricsJson(schemaResults), null, 2)}\n`,
  )
}

interface GetMetricsNotesInput {
  schemaResults: SchemaResult[]
  holaPath: string | undefined
}

function getMetricsNotes({ schemaResults, holaPath }: GetMetricsNotesInput) {
  const routingCalls = schemaResults.flatMap(({ schema, labelled }) =>
    labelled.flatMap(({ result }) =>
      result.routingMs.map((ms) => ({ ms, refs: schema.refs.length })),
    ),
  )
  const totalRoutingMs = routingCalls.reduce((sum, call) => sum + call.ms, 0)
  const totalRoutes = routingCalls.reduce((sum, call) => sum + call.refs, 0)
  return [
    'Rows are labelled like the comparison pages. Which label is which variant is only in keys.md and keys/<schema>.json.',
    'Hard metrics (target 0): overlaps, through (edge segment inside a table), shared (pairs of edges with collinear overlap and no common port; edges from one port may share a trunk), off-row (edge ends not on their field row).',
    'Score: weighted sum, lower is better (weights in src/metrics/score.ts).',
    'Stability: prev = optimizer re-layout of the edited schema from the base layout; fresh = re-layout of the edited schema from scratch with the same seed; seed+1 = the unedited schema laid out with the next seed, i.e. the displacement caused by the seed alone.',
    `libavoid: ${routingCalls.length} routing calls, mean ${(totalRoutingMs / Math.max(1, routingCalls.length)).toFixed(1)} ms per call, ${(totalRoutingMs / Math.max(1, totalRoutes)).toFixed(3)} ms per route.`,
    holaPath === undefined
      ? 'HOLA: not available (no binary configured).'
      : `HOLA binary: ${holaPath}`,
  ]
}

function getMetricsTable(schemaResults: SchemaResult[]): PageTable {
  return {
    title: 'Metrics per label',
    columns: ['schema', 'label', ...metricColumns.map(({ label }) => label)],
    rows: schemaResults.flatMap(({ fixture, schema, labelled }) =>
      labelled.map(({ label, result }) => [
        `${fixture.name} (${schema.tables.length}t/${schema.refs.length}r/${schema.groups.length}g)`,
        label,
        ...metricColumns.map(({ format }) => format(result)),
      ]),
    ),
  }
}

function getRoutingTable(schemaResults: SchemaResult[]): PageTable {
  return {
    title: 'libavoid routing time',
    columns: ['schema', 'refs', 'calls', 'ms per call', 'ms per route'],
    rows: schemaResults.map(({ fixture, schema, labelled }) => {
      const calls = labelled.flatMap(({ result }) => result.routingMs)
      const mean =
        calls.reduce((sum, ms) => sum + ms, 0) / Math.max(1, calls.length)
      return [
        fixture.name,
        String(schema.refs.length),
        String(calls.length),
        mean.toFixed(1),
        (mean / Math.max(1, schema.refs.length)).toFixed(3),
      ]
    }),
  }
}

function getStabilityTable(schemaResults: SchemaResult[]): PageTable {
  return {
    title:
      'Stability of the optimizer (displacement of pre-existing tables, px after median alignment)',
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
      'moved (seed+1)',
      'mean (seed+1)',
    ],
    rows: schemaResults.flatMap(({ fixture, stability }) =>
      (stability?.scenarios ?? []).map((result) => [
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
        String(stability?.seedSpread.movedTables ?? ''),
        stability?.seedSpread.meanDistance.toFixed(0) ?? '',
      ]),
    ),
  }
}

function getMetricsJson(schemaResults: SchemaResult[]) {
  return schemaResults.map(({ fixture, schema, labelled, stability }) => ({
    schema: fixture.name,
    tables: schema.tables.length,
    refs: schema.refs.length,
    groups: schema.groups.length,
    labels: labelled.map(({ label, result }) => ({
      label,
      hard: result.metrics.hard,
      soft: result.metrics.soft,
      score: result.score,
    })),
    stability:
      stability === undefined
        ? undefined
        : {
            seedSpread: serializeDisplacement(stability.seedSpread),
            scenarios: stability.scenarios.map((result) => ({
              edit: result.edit,
              withPrevious: serializeDisplacement(result.withPrevious),
              fresh: serializeDisplacement(result.fresh),
              scoreWithPrevious: result.scoreWithPrevious,
              scoreFresh: result.scoreFresh,
            })),
          },
  }))
}

function serializeDisplacement({ distanceByTable, ...rest }: Displacement) {
  return { ...rest, distanceByTable: Object.fromEntries(distanceByTable) }
}

interface WriteKeysInput {
  outDir: string
  schemaResults: SchemaResult[]
}

export async function writeKeys({ outDir, schemaResults }: WriteKeysInput) {
  for (const { fixture, labelled } of schemaResults)
    await Bun.write(
      join(outDir, 'keys', `${fixture.name}.json`),
      `${JSON.stringify(
        Object.fromEntries(
          labelled.map(({ label, result }) => [
            label,
            {
              variant: result.variant,
              runtimeMs: result.runtimeMs,
              routingMs: result.routingMs,
              note: result.note,
            },
          ]),
        ),
        null,
        2,
      )}\n`,
    )

  await Bun.write(
    join(outDir, 'keys.md'),
    [
      '# Comparison keys (open after judging)',
      '',
      'Runtime is layout plus libavoid routing. The layout JSON of each label is next to its SVG: `<schema>/<label>.json`.',
      ...schemaResults.flatMap(({ fixture, labelled }) => [
        '',
        `## ${fixture.name}`,
        '',
        renderMarkdownTable({
          columns: ['label', 'variant', 'runtime ms', 'libavoid calls', 'note'],
          rows: labelled.map(({ label, result }) => [
            label,
            result.variant,
            String(Math.round(result.runtimeMs)),
            String(result.routingMs.length),
            result.note,
          ]),
        }),
      ]),
      '',
    ].join('\n'),
  )
}

interface WriteIndexInput {
  outDir: string
  schemaResults: SchemaResult[]
}

export async function writeIndex({ outDir, schemaResults }: WriteIndexInput) {
  await Bun.write(
    join(outDir, 'index.html'),
    renderIndexPage({
      entries: schemaResults.map(({ fixture, schema }) => ({
        name: fixture.name,
        tables: schema.tables.length,
        refs: schema.refs.length,
      })),
    }),
  )
}
