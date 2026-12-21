import {
  applySchemaEdit,
  type Displacement,
  evaluateLayout,
  evaluatePositionsJob,
  getDisplacement,
  getRouteLayout,
  inferClusters,
  type LayoutDeps,
  layoutSchema,
  type Metrics,
  type Positions,
  SchemaEdit,
} from '#src/features/layout/index'
import {
  getMovedTables,
  insertPinned,
} from '#src/features/profile/model/pinned-insertion'
import type { Cluster, Schema, Table } from '#src/features/schema/index'
import type { EvaluationPool } from '#src/ports'

export interface ProfileDeps extends LayoutDeps {
  pool: EvaluationPool
}

export interface IncrementalOutcome {
  name: string
  ms: number
  phasesMs: Record<string, number>
  candidates: number
  fullEvaluations: number
  score: number
  metrics: Metrics
  displacement: Omit<Displacement, 'distanceByTable'>
  movedTables: number
}

export interface IncrementalReport {
  fixture: string
  tables: number
  refs: number
  addedTable: string
  clustersChanged: boolean
  baseScore: number
  outcomes: IncrementalOutcome[]
}

interface RunIncrementalInput {
  schema: Schema
  base: Positions
  seed: number
  iterationScale: number
  refinePasses: number
  withRelayouts: boolean
}

export async function runIncremental(
  deps: ProfileDeps,
  {
    schema,
    base,
    seed,
    iterationScale,
    refinePasses,
    withRelayouts,
  }: RunIncrementalInput,
): Promise<IncrementalReport> {
  const edited = applySchemaEdit({ schema, edit: SchemaEdit.AddTable })
  const addedTable = edited.tables.find(
    (table) => !schema.tables.some((existing) => existing.id === table.id),
  )
  if (addedTable === undefined) throw new Error('The edit added no table')
  const outcomes: IncrementalOutcome[] = []

  const baseClusters = inferClusters(schema)
  const baseScore = evaluateLayout({
    schema: { ...schema, clusters: baseClusters },
    positions: base,
    route: getRouteLayout({ routeEdges: deps.router.routeEdges }),
  }).score.total
  for (const pinClusters of [true, false])
    for (const parallel of [true, false])
      for (const prefilter of [false, true])
        outcomes.push(
          await insertGreedily({
            schema: edited,
            base,
            deps,
            table: addedTable,
            parallel,
            prefilter,
            clusters: pinClusters ? baseClusters : undefined,
          }),
        )

  if (withRelayouts)
    for (const previous of [base, undefined]) {
      const startedAt = performance.now()
      const result = await layoutSchema(deps, {
        schema: edited,
        seed,
        previous,
        iterationScale,
        refinePasses,
      })
      outcomes.push({
        name: `${previous === undefined ? 'fresh layout' : '--prev re-layout'} (scale ${iterationScale}, ${refinePasses} refinement passes max, ${result.stats.refine.passes} run)`,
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
        movedTables: getMovedTables({ base, positions: result.positions }),
      })
    }

  return {
    fixture: schema.name,
    tables: edited.tables.length,
    refs: edited.refs.length,
    addedTable: addedTable.id,
    clustersChanged:
      JSON.stringify(baseClusters.map(({ tableIds }) => tableIds)) !==
      JSON.stringify(
        inferClusters(edited)
          .map(({ tableIds }) =>
            tableIds.filter((tableId) => tableId !== addedTable.id),
          )
          .filter((tableIds) => tableIds.length > 0),
      ),
    baseScore,
    outcomes,
  }
}

interface InsertGreedilyInput {
  schema: Schema
  base: Positions
  deps: ProfileDeps
  table: Table
  parallel: boolean
  prefilter: boolean
  clusters: Cluster[] | undefined
}

async function insertGreedily({
  schema: input,
  base,
  deps,
  table,
  parallel,
  prefilter,
  clusters,
}: InsertGreedilyInput): Promise<IncrementalOutcome> {
  const startedAt = performance.now()
  const schema = { ...input, clusters: clusters ?? inferClusters(input) }
  const clustersMs = performance.now() - startedAt
  const insertion = await insertPinned({
    schema,
    base,
    tableIds: [table.id],
    evaluatePositions: parallel
      ? deps.pool.evaluatePositions
      : (job) =>
          Promise.resolve(
            evaluatePositionsJob({ job, routeEdges: deps.router.routeEdges }),
          ),
    shortlistSize: prefilter ? 8 : undefined,
  })

  return {
    name: `pinned greedy insertion, ${clusters === undefined ? 're-inferred' : 'pinned'} clusters, ${prefilter ? 'cheap prefilter + top 8 full' : 'all spots full'}, ${parallel ? 'worker pool' : 'single thread'}${insertion.relaxedClusterFrame ? ', own cluster box may cover other tables' : ''}${insertion.relaxedGroupFrame ? ', own group box may cover other tables' : ''}`,
    ms: performance.now() - startedAt,
    phasesMs: {
      clusters: clustersMs,
      'candidates and scoring': performance.now() - startedAt - clustersMs,
    },
    candidates: insertion.candidates,
    fullEvaluations: insertion.fullEvaluations,
    score: insertion.total,
    metrics: insertion.metrics,
    displacement: summarizeDisplacement({
      previous: base,
      next: insertion.positions,
    }),
    movedTables: getMovedTables({ base, positions: insertion.positions }),
  }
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
    `Edit: add table \`${report.addedTable}\` with one ref to the most referenced table; edited schema has ${report.tables} tables and ${report.refs} refs. Auto-clusters of the old tables changed by the edit: ${report.clustersChanged ? 'yes' : 'no'}. Score of the base layout on the unedited schema: ${Math.round(report.baseScore)}.`,
    '',
    'Pinned greedy insertion keeps every existing table at its exact base position and places only the new table; "Exact moves" counts existing tables whose position differs at all, "Moved tables" is the displacement after median alignment.',
    '',
    '| Method | Time s | Candidates | Full evals | Score | vs base | Hard | Crossings | Exact moves | Moved tables | Mean move px | Max move px | Phases ms |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ...report.outcomes.map((outcome) => {
      const { hard } = outcome.metrics
      const delta = Math.round(outcome.score - report.baseScore)
      return `| ${outcome.name} | ${(outcome.ms / 1000).toFixed(2)} | ${outcome.candidates} | ${outcome.fullEvaluations} | ${Math.round(outcome.score)} | ${delta >= 0 ? '+' : ''}${delta} | ${hard.tableOverlaps + hard.edgesThroughTables + hard.sharedSegments + hard.endpointsOffRow} | ${outcome.metrics.soft.crossings} | ${outcome.movedTables} | ${outcome.displacement.movedTables} | ${Math.round(outcome.displacement.meanDistance)} | ${Math.round(outcome.displacement.maxDistance)} | ${Object.entries(
        outcome.phasesMs,
      )
        .map(([name, ms]) => `${name} ${Math.round(ms)}`)
        .join(', ')} |`
    }),
  ].join('\n')
}
