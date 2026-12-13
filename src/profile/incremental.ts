import { range } from 'es-toolkit'
import type { Avoid } from 'libavoid-js'

import { inferClusters } from '#src/analysis/index'
import type { Positions } from '#src/geometry/index'
import {
  cheapScoreWeights,
  evaluateLayout,
  type Metrics,
} from '#src/metrics/index'
import {
  type Displacement,
  getDisplacement,
  optimizeLayout,
} from '#src/optimizer/index'
import { getDisplacementPenalty, getOptimizeMode } from '#src/optimizer/mode'
import type { FullCandidate } from '#src/optimizer/phases'
import { evaluateStates } from '#src/optimizer/pool'
import { reinsertTable } from '#src/optimizer/refine'
import {
  type Block,
  cloneState,
  type ColumnsState,
  getLevels,
  getTableBlocks,
  realizeState,
} from '#src/optimizer/state'
import { routeManhattan } from '#src/routing/index'
import type { Cluster, Schema, Table } from '#src/schema/index'
import { applySchemaEdit, SchemaEdit } from '#src/stability/index'

export interface IncrementalOutcome {
  name: string
  ms: number
  phasesMs: Record<string, number>
  candidates: number
  fullEvaluations: number
  score: number
  metrics: Metrics
  displacement: Omit<Displacement, 'distanceByTable'>
}

export interface IncrementalReport {
  fixture: string
  tables: number
  refs: number
  addedTable: string
  clustersChanged: boolean
  outcomes: IncrementalOutcome[]
}

interface RunIncrementalInput {
  schema: Schema
  base: Positions
  avoid: Avoid
  seed: number
  iterationScale: number
  refinePasses: number
  withPrevious: boolean
}

export async function runIncremental({
  schema,
  base,
  avoid,
  seed,
  iterationScale,
  refinePasses,
  withPrevious,
}: RunIncrementalInput): Promise<IncrementalReport> {
  const edited = applySchemaEdit({ schema, edit: SchemaEdit.AddTable })
  const addedTable = edited.tables.find(
    (table) => !schema.tables.some((existing) => existing.id === table.id),
  )
  if (addedTable === undefined) throw new Error('The edit added no table')
  const outcomes: IncrementalOutcome[] = []

  const baseClusters = inferClusters(schema)
  for (const pinClusters of [true, false])
    for (const parallel of [true, false])
      for (const prefilter of [false, true])
        outcomes.push(
          await insertGreedily({
            schema: edited,
            base,
            avoid,
            table: addedTable,
            parallel,
            prefilter,
            clusters: pinClusters ? baseClusters : undefined,
          }),
        )

  if (withPrevious) {
    const startedAt = performance.now()
    const result = await optimizeLayout({
      schema: edited,
      avoid,
      seed,
      previous: base,
      iterationScale,
      refinePasses,
    })
    outcomes.push({
      name: `--prev re-layout (scale ${iterationScale}, ${refinePasses} refinement passes max, ${result.stats.refine.passes} run)`,
      ms: performance.now() - startedAt,
      phasesMs: {},
      candidates: 0,
      fullEvaluations: result.stats.fullEvaluations,
      score: result.score.total,
      metrics: result.metrics,
      displacement: summarizeDisplacement({
        previous: base,
        next: result.positions,
      }),
    })
  }

  return {
    fixture: schema.name,
    tables: edited.tables.length,
    refs: edited.refs.length,
    addedTable: addedTable.id,
    clustersChanged:
      JSON.stringify(inferClusters(schema).map(({ tableIds }) => tableIds)) !==
      JSON.stringify(
        inferClusters(edited)
          .map(({ tableIds }) =>
            tableIds.filter((tableId) => tableId !== addedTable.id),
          )
          .filter((tableIds) => tableIds.length > 0),
      ),
    outcomes,
  }
}

interface InsertGreedilyInput {
  schema: Schema
  base: Positions
  avoid: Avoid
  table: Table
  parallel: boolean
  prefilter: boolean
  clusters: Cluster[] | undefined
}

async function insertGreedily({
  schema: input,
  base,
  avoid,
  table,
  parallel,
  prefilter,
  clusters,
}: InsertGreedilyInput): Promise<IncrementalOutcome> {
  const phasesMs: Record<string, number> = {}
  const startedAt = performance.now()
  let mark = startedAt
  const lap = (name: string) => {
    const now = performance.now()
    phasesMs[name] = now - mark
    mark = now
  }

  const schema = { ...input, clusters: clusters ?? inferClusters(input) }
  lap('clusters')
  const mode = await getOptimizeMode({ schema, previous: base })
  const start = mode.starts[0]?.state
  if (start === undefined) throw new Error('No previous start state')
  lap('read previous state')
  const tablesById = new Map(schema.tables.map((item) => [item.id, item]))
  const candidates = [
    start,
    ...getInsertionStates({ state: start, tableId: table.id, tablesById }),
  ]
  lap('candidate states')
  const shortlisted = prefilter
    ? shortlistByCheapScore({ schema, base, candidates, tablesById, keep: 8 })
    : candidates
  if (prefilter) lap('cheap prefilter')
  const evaluated = await evaluateStates({
    schema,
    previous: base,
    states: shortlisted,
    avoid,
    parallel,
  })
  lap('full scoring')
  const best = pickBest(evaluated)

  return {
    name: `greedy insertion, ${clusters === undefined ? 're-inferred' : 'pinned'} clusters, ${prefilter ? 'cheap prefilter + top 8 full' : 'all slots full'}, ${parallel ? 'worker pool' : 'single thread'}`,
    ms: performance.now() - startedAt,
    phasesMs,
    candidates: candidates.length,
    fullEvaluations: shortlisted.length,
    score: best.total,
    metrics: best.metrics,
    displacement: summarizeDisplacement({
      previous: base,
      next: best.positions,
    }),
  }
}

function pickBest(candidates: FullCandidate[]) {
  const [first, ...rest] = candidates
  if (first === undefined) throw new Error('No candidates')
  return rest.reduce(
    (leader, candidate) =>
      candidate.total < leader.total ? candidate : leader,
    first,
  )
}

interface ShortlistByCheapScoreInput {
  schema: Schema
  base: Positions
  candidates: ColumnsState[]
  tablesById: Map<string, Table>
  keep: number
}

function shortlistByCheapScore({
  schema,
  base,
  candidates,
  tablesById,
  keep,
}: ShortlistByCheapScoreInput) {
  return candidates
    .map((state) => {
      const positions = realizeState({ state, tablesById })
      const { score } = evaluateLayout({
        schema,
        positions,
        route: routeManhattan,
        weights: cheapScoreWeights,
      })
      return {
        state,
        cheap:
          score.total +
          getDisplacementPenalty({ previous: base, next: positions }),
      }
    })
    .toSorted((a, b) => a.cheap - b.cheap)
    .slice(0, keep)
    .map(({ state }) => state)
}

interface GetInsertionStatesInput {
  state: ColumnsState
  tableId: string
  tablesById: Map<string, Table>
}

function getInsertionStates({
  state,
  tableId,
  tablesById,
}: GetInsertionStatesInput): ColumnsState[] {
  const block = getTableBlocks(state).find((candidate) =>
    candidate.columns.some((column) => column.includes(tableId)),
  )
  if (block === undefined) return []
  if (block.columns.flat().length > 1)
    return block.columns.flatMap((column, targetIndex) =>
      range(column.includes(tableId) ? column.length : column.length + 1).map(
        (slot) =>
          reinsertTable({
            state,
            blockId: block.id,
            tableId,
            targetIndex,
            slot,
            tablesById,
          }),
      ),
    )

  const level = findLevel({ state, blockId: block.id })
  if (level === undefined) return []
  const remaining = level.macroColumns
    .map((macroColumn) =>
      macroColumn.filter((candidate) => candidate.id !== block.id),
    )
    .filter((macroColumn) => macroColumn.length > 0)
  const intoColumns = remaining.flatMap((macroColumn, macroIndex) =>
    range(macroColumn.length + 1).map((slot) =>
      withPlacedBlock({
        state,
        blockId: block.id,
        place: (macroColumns, moved) => {
          macroColumns[macroIndex]?.splice(slot, 0, moved)
        },
      }),
    ),
  )
  const asNewColumns = range(remaining.length + 1).map((insertAt) =>
    withPlacedBlock({
      state,
      blockId: block.id,
      place: (macroColumns, moved) => {
        macroColumns.splice(insertAt, 0, [moved])
      },
    }),
  )
  return [...intoColumns, ...asNewColumns]
}

interface FindLevelInput {
  state: ColumnsState
  blockId: string
}

function findLevel({ state, blockId }: FindLevelInput) {
  return getLevels(state).find((candidate) =>
    candidate.macroColumns.some((macroColumn) =>
      macroColumn.some((block) => block.id === blockId),
    ),
  )
}

interface WithPlacedBlockInput {
  state: ColumnsState
  blockId: string
  place: (macroColumns: Block[][], block: Block) => void
}

function withPlacedBlock({ state, blockId, place }: WithPlacedBlockInput) {
  const next = cloneState(state)
  const level = findLevel({ state: next, blockId })
  const block = level?.macroColumns
    .flat()
    .find((candidate) => candidate.id === blockId)
  if (level === undefined || block === undefined) return next
  const macroColumns = level.macroColumns
    .map((macroColumn) =>
      macroColumn.filter((candidate) => candidate.id !== blockId),
    )
    .filter((macroColumn) => macroColumn.length > 0)
  place(macroColumns, { ...block, offsetRows: 0 })
  level.macroColumns = macroColumns
  return next
}

interface SummarizeDisplacementInput {
  previous: Positions
  next: Positions
}

function summarizeDisplacement({ previous, next }: SummarizeDisplacementInput) {
  const { movedTables, meanDistance, maxDistance } = getDisplacement({
    previous,
    next,
  })
  return { movedTables, meanDistance, maxDistance }
}

export function renderIncrementalReport(report: IncrementalReport) {
  return [
    `# Incremental re-layout: ${report.fixture}`,
    '',
    `Edit: add table \`${report.addedTable}\` with one ref to the most referenced table; edited schema has ${report.tables} tables and ${report.refs} refs. Auto-clusters of the old tables changed by the edit: ${report.clustersChanged ? 'yes' : 'no'}.`,
    '',
    '| Method | Time s | Candidates | Full evals | Score | Hard | Crossings | Moved tables | Mean move px | Max move px | Phases ms |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ...report.outcomes.map((outcome) => {
      const { hard } = outcome.metrics
      return `| ${outcome.name} | ${(outcome.ms / 1000).toFixed(2)} | ${outcome.candidates} | ${outcome.fullEvaluations} | ${Math.round(outcome.score)} | ${hard.tableOverlaps + hard.edgesThroughTables + hard.sharedSegments + hard.endpointsOffRow} | ${outcome.metrics.soft.crossings} | ${outcome.displacement.movedTables} | ${Math.round(outcome.displacement.meanDistance)} | ${Math.round(outcome.displacement.maxDistance)} | ${Object.entries(
        outcome.phasesMs,
      )
        .map(([name, ms]) => `${name} ${Math.round(ms)}`)
        .join(', ')} |`
    }),
  ].join('\n')
}
