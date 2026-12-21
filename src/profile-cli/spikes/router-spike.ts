import type { Avoid } from 'libavoid-js'

import {
  type AttemptedEdge,
  buildRouter,
  defaultRouterSettings,
  getObstacleRect,
  readRoutes,
  type RouterSettings,
} from '#src/adapters/libavoid/index'
import {
  computeMetrics,
  getTableRects,
  type Metrics,
  type Positions,
  type Rect,
  scoreMetrics,
} from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

interface OptionVariant {
  name: string
  settings: Partial<RouterSettings>
}

const optionVariants: OptionVariant[] = [
  { name: 'current (bundled pass)', settings: {} },
  {
    name: 'nudged pass (nudgeSharedPathsWithCommonEndPoint on)',
    settings: { nudgeCommonEndPoint: true },
  },
  {
    name: 'fixedSharedPathPenalty 0 (was 200)',
    settings: { sharedPathPenalty: 0 },
  },
  { name: 'fixedSharedPathPenalty 50', settings: { sharedPathPenalty: 50 } },
  {
    name: 'fixedSharedPathPenalty 1000',
    settings: { sharedPathPenalty: 1000 },
  },
  { name: 'crossingPenalty 200 (was 0)', settings: { crossingPenalty: 200 } },
  { name: 'segmentPenalty 10 (was 40)', settings: { segmentPenalty: 10 } },
  {
    name: 'segmentPenalty 1 (0 asserts in libavoid)',
    settings: { segmentPenalty: 1 },
  },
  { name: 'segmentPenalty 100', settings: { segmentPenalty: 100 } },
  {
    name: 'idealNudgingDistance 4 (was 10)',
    settings: { idealNudgingDistance: 4 },
  },
  { name: 'idealNudgingDistance 20', settings: { idealNudgingDistance: 20 } },
  {
    name: 'shapeBufferDistance 6 (was 12)',
    settings: { shapeBufferDistance: 6 },
  },
  { name: 'shapeBufferDistance 24', settings: { shapeBufferDistance: 24 } },
  {
    name: 'nudgeOrthogonalTouchingColinearSegments off (was on)',
    settings: { nudgeTouchingColinear: false },
  },
  {
    name: 'performUnifyingNudgingPreprocessingStep off (was on)',
    settings: { unifyingNudging: false },
  },
  {
    name: 'improveHyperedgeRoutesMovingJunctions off (was on)',
    settings: { improveHyperedgeJunctions: false },
  },
  {
    name: 'penaliseOrthogonalSharedPathsAtConnEnds on (was off)',
    settings: { penaliseSharedPathsAtConnEnds: true },
  },
  {
    name: 'nudgeOrthogonalSegmentsConnectedToShapes on (was off)',
    settings: { nudgeShapeSegments: true },
  },
  {
    name: 'minimal penalties (shared 0, segment 1)',
    settings: { sharedPathPenalty: 0, segmentPenalty: 1 },
  },
]

interface RouteSceneInput {
  avoid: Avoid
  schema: Schema
  rectsByTable: Map<string, Rect>
  settings: RouterSettings
}

function routeScene({
  avoid,
  schema,
  rectsByTable,
  settings,
}: RouteSceneInput) {
  const setupAt = performance.now()
  const { router, connectors } = buildRouter({
    avoid,
    schema,
    rectsByTable,
    settings,
  })
  const processAt = performance.now()
  router.processTransaction()
  const readAt = performance.now()
  const edges = readRoutes({ schema, rectsByTable, connectors })
  router.delete()
  return { edges, setupMs: processAt - setupAt, processMs: readAt - processAt }
}

interface AuditRouterOptionsInput {
  name: string
  avoid: Avoid
  schema: Schema
  positions: Positions
  repeat: number
}

export function auditRouterOptions({
  name,
  avoid,
  schema,
  positions,
  repeat,
}: AuditRouterOptionsInput) {
  const rectsByTable = getTableRects({ schema, positions })
  const rows = optionVariants.map((variant) => {
    const settings = { ...defaultRouterSettings, ...variant.settings }
    routeScene({ avoid, schema, rectsByTable, settings })
    const runs = Array.from({ length: repeat }, () =>
      routeScene({ avoid, schema, rectsByTable, settings }),
    )
    const [first] = runs
    if (first === undefined) throw new Error('No runs')
    const processMs =
      runs.reduce((sum, run) => sum + run.processMs, 0) / runs.length
    return {
      variant,
      processMs,
      edges: first.edges,
      ...describeEdges({ schema, positions, edges: first.edges }),
    }
  })
  const [baseline] = rows
  if (baseline === undefined) throw new Error('No baseline')

  return [
    `# libavoid options audit, ${name}`,
    '',
    `${schema.tables.length} tables, ${schema.refs.length} refs; one libavoid pass on a fixed layout, processTransaction mean of ${repeat} runs after one warm-up. Quality is the metrics of that single pass (no nudged fallback). Changed routes: edges whose polyline differs from the current setting.`,
    '',
    '| Setting | processTransaction ms | vs current | Changed routes | Invalid | Shared (hard) | Through tables | Off row | Crossings | Bends | Length | Score |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows
      .map((row) =>
        [
          row.variant.name,
          formatMs(row.processMs),
          `${Math.round((row.processMs / baseline.processMs) * 100)}%`,
          countChangedRoutes(row.edges, baseline.edges),
          row.invalid,
          row.metrics.hard.sharedSegments,
          row.metrics.hard.edgesThroughTables,
          row.metrics.hard.endpointsOffRow,
          row.metrics.soft.crossings,
          row.metrics.soft.bends,
          Math.round(row.metrics.soft.length),
          Math.round(row.score),
        ].join(' | '),
      )
      .map((line) => `| ${line} |`),
  ].join('\n')
}

interface DescribeEdgesInput {
  schema: Schema
  positions: Positions
  edges: AttemptedEdge[]
}

function describeEdges({ schema, positions, edges }: DescribeEdgesInput) {
  const metrics: Metrics = computeMetrics({ schema, positions, edges })
  return {
    metrics,
    score: scoreMetrics({ metrics }).total,
    invalid: edges.filter((edge) => !edge.isValid).length,
  }
}

function countChangedRoutes(
  edges: AttemptedEdge[],
  reference: AttemptedEdge[],
) {
  return edges.filter((edge, index) => !isSameRoute(edge, reference[index]))
    .length
}

function isSameRoute(edge: AttemptedEdge, other: AttemptedEdge | undefined) {
  if (other === undefined) return false
  if (edge.points.length !== other.points.length) return false
  return edge.points.every((point, index) => {
    const otherPoint = other.points[index]
    return (
      otherPoint !== undefined &&
      Math.abs(point.x - otherPoint.x) < 1e-6 &&
      Math.abs(point.y - otherPoint.y) < 1e-6
    )
  })
}

interface MeasureRouterSessionInput {
  name: string
  avoid: Avoid
  schema: Schema
  positions: Positions
  trials: number
}

interface SessionTrial {
  pairCount: number
  movedTables: number
  sessionMs: number
  freshMs: number
  freshSetupMs: number
  rerouted: number
  differFromFresh: number
  scoreDelta: number
  crossingsDelta: number
  sharedDelta: number
  sessionOffRow: number
  revertMs: number
  revertDiffersFromBase: number
}

export function measureRouterSession({
  name,
  avoid,
  schema,
  positions,
  trials,
}: MeasureRouterSessionInput) {
  const settings = defaultRouterSettings
  const baseRects = getTableRects({ schema, positions })
  const tableIds = [...baseRects.keys()]
  const { router, shapesByTable, connectors } = buildRouter({
    avoid,
    schema,
    rectsByTable: baseRects,
    settings,
  })
  let rerouted = 0
  for (const { connector } of connectors)
    connector.setCallback(() => {
      rerouted += 1
    })
  const initialAt = performance.now()
  router.processTransaction()
  const initialMs = performance.now() - initialAt
  const baseEdges = readRoutes({
    schema,
    rectsByTable: baseRects,
    connectors,
  })
  const results: SessionTrial[] = []

  for (const pairCount of [1, 3, 10]) {
    for (let trial = 0; trial < trials; trial += 1) {
      const movedRects = getSwappedRects({
        rectsByTable: baseRects,
        tableIds,
        pairCount,
        trial,
      })
      rerouted = 0
      for (const [tableId, rect] of movedRects) {
        const shape = shapesByTable.get(tableId)
        if (shape !== undefined)
          router.moveShape(
            shape,
            getObstacleRect({ rect, pinOffset: settings.pinOffset }),
          )
      }
      const sessionAt = performance.now()
      router.processTransaction()
      const sessionMs = performance.now() - sessionAt
      const nextRects = new Map([...baseRects, ...movedRects])
      const sessionEdges = readRoutes({
        schema,
        rectsByTable: nextRects,
        connectors,
      })
      const reroutedCount = rerouted

      const nextPositions = new Map(
        [...nextRects].map(([tableId, rect]) => [
          tableId,
          { x: rect.x, y: rect.y },
        ]),
      )
      const fresh = routeScene({
        avoid,
        schema,
        rectsByTable: nextRects,
        settings,
      })
      const sessionQuality = describeEdges({
        schema,
        positions: nextPositions,
        edges: sessionEdges,
      })
      const freshQuality = describeEdges({
        schema,
        positions: nextPositions,
        edges: fresh.edges,
      })

      for (const [tableId] of movedRects) {
        const shape = shapesByTable.get(tableId)
        const rect = baseRects.get(tableId)
        if (shape !== undefined && rect !== undefined)
          router.moveShape(
            shape,
            getObstacleRect({ rect, pinOffset: settings.pinOffset }),
          )
      }
      const revertAt = performance.now()
      router.processTransaction()
      const revertMs = performance.now() - revertAt
      const revertEdges = readRoutes({
        schema,
        rectsByTable: baseRects,
        connectors,
      })

      results.push({
        pairCount,
        movedTables: movedRects.size,
        sessionMs,
        freshMs: fresh.processMs,
        freshSetupMs: fresh.setupMs,
        rerouted: reroutedCount,
        differFromFresh: countChangedRoutes(sessionEdges, fresh.edges),
        scoreDelta: sessionQuality.score - freshQuality.score,
        crossingsDelta:
          sessionQuality.metrics.soft.crossings -
          freshQuality.metrics.soft.crossings,
        sharedDelta:
          sessionQuality.metrics.hard.sharedSegments -
          freshQuality.metrics.hard.sharedSegments,
        sessionOffRow: sessionQuality.metrics.hard.endpointsOffRow,
        revertMs,
        revertDiffersFromBase: countChangedRoutes(revertEdges, baseEdges),
      })
    }
  }
  router.delete()

  const groups = [...new Set(results.map((result) => result.pairCount))]
  return [
    `# libavoid router session, ${name}`,
    '',
    `${schema.tables.length} tables, ${schema.refs.length} refs; one Router kept alive (bundled settings), initial processTransaction ${formatMs(initialMs)} ms. Each trial swaps the positions of 1, 3 or 10 pairs of nearest tables with moveShape, runs processTransaction, compares with a fresh Router on the same positions, then moves the shapes back and runs processTransaction again. Means over ${trials} trials per row.`,
    '',
    '| Moved tables | Session processTransaction ms | Fresh processTransaction ms | Fresh setup ms | Connectors re-routed (callbacks) | Routes differing from fresh | Score session - fresh | Crossings session - fresh | Shared session - fresh | Off row session | Revert ms | Routes differing from base after revert |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...groups.map((pairCount) => {
      const rows = results.filter((result) => result.pairCount === pairCount)
      const mean = (pick: (row: SessionTrial) => number) =>
        rows.reduce((sum, row) => sum + pick(row), 0) / Math.max(1, rows.length)
      return `| ${mean((row) => row.movedTables).toFixed(1)} | ${formatMs(mean((row) => row.sessionMs))} | ${formatMs(mean((row) => row.freshMs))} | ${formatMs(mean((row) => row.freshSetupMs))} | ${mean((row) => row.rerouted).toFixed(1)} / ${connectors.length} | ${mean((row) => row.differFromFresh).toFixed(1)} | ${mean((row) => row.scoreDelta).toFixed(1)} | ${mean((row) => row.crossingsDelta).toFixed(2)} | ${mean((row) => row.sharedDelta).toFixed(2)} | ${mean((row) => row.sessionOffRow).toFixed(2)} | ${formatMs(mean((row) => row.revertMs))} | ${mean((row) => row.revertDiffersFromBase).toFixed(1)} |`
    }),
    '',
    `Trials where session routes equal fresh routes: ${results.filter((result) => result.differFromFresh === 0).length} of ${results.length}. Trials where a revert restored the base routes exactly: ${results.filter((result) => result.revertDiffersFromBase === 0).length} of ${results.length}.`,
  ].join('\n')
}

interface GetSwappedRectsInput {
  rectsByTable: Map<string, Rect>
  tableIds: string[]
  pairCount: number
  trial: number
}

function getSwappedRects({
  rectsByTable,
  tableIds,
  pairCount,
  trial,
}: GetSwappedRectsInput) {
  const moved = new Map<string, Rect>()
  for (let pair = 0; pair < pairCount; pair += 1) {
    const tableId = tableIds[(trial * 37 + pair * 53) % tableIds.length]
    if (tableId === undefined || moved.has(tableId)) continue
    const rect = rectsByTable.get(tableId)
    if (rect === undefined) continue
    const nearest = tableIds
      .filter((otherId) => otherId !== tableId && !moved.has(otherId))
      .map((otherId) => ({ otherId, rect: rectsByTable.get(otherId) }))
      .flatMap(({ otherId, rect: other }) =>
        other === undefined
          ? []
          : [
              {
                otherId,
                other,
                distance: Math.hypot(other.x - rect.x, other.y - rect.y),
              },
            ],
      )
      .toSorted((a, b) => a.distance - b.distance)[0]
    if (nearest === undefined) continue
    moved.set(tableId, { ...rect, x: nearest.other.x, y: nearest.other.y })
    moved.set(nearest.otherId, { ...nearest.other, x: rect.x, y: rect.y })
  }
  return moved
}

function formatMs(ms: number) {
  return ms.toFixed(1)
}
