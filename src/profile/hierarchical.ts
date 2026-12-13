import type { Avoid } from 'libavoid-js'

import { inferClusters } from '#src/analysis/index'
import { getBounds, getTableRects, type Positions } from '#src/geometry/index'
import { evaluateLayout, type Metrics } from '#src/metrics/index'
import { optimizeLayout } from '#src/optimizer/index'
import { getStateFromPositions, OffsetReading } from '#src/optimizer/start'
import { realizeState } from '#src/optimizer/state'
import { createLibavoidRouter, type RoutedEdge } from '#src/routing/index'
import type { Schema } from '#src/schema/index'

const groupGap = 240
const workerCount = 8

interface GroupRun {
  groupId: string
  tables: number
  ms: number
  positions: Positions
}

export interface HierarchicalEstimate {
  groups: GroupRun[]
  sequentialMs: number
  packedMs: number
  assemblyMs: number
  routeMs: number
  score: number
  metrics: Metrics
  positions: Positions
  edges: RoutedEdge[]
  schema: Schema
}

interface EstimateHierarchicalInput {
  schema: Schema
  avoid: Avoid
  seed: number
  seedCount: number
}

export async function estimateHierarchical({
  schema: input,
  avoid,
  seed,
  seedCount,
}: EstimateHierarchicalInput): Promise<HierarchicalEstimate> {
  const schema = { ...input, clusters: inferClusters(input) }
  const groups: GroupRun[] = []

  for (const group of schema.groups) {
    const tableIds = new Set(group.tableIds)
    const subSchema: Schema = {
      ...input,
      tables: input.tables.filter((table) => tableIds.has(table.id)),
      refs: input.refs.filter((ref) =>
        tableIds.has(ref.source.tableId)
          ? tableIds.has(ref.target.tableId)
          : false,
      ),
      groups: [group],
      clusters: [],
    }
    const startedAt = performance.now()
    const result = await optimizeLayout({
      schema: subSchema,
      avoid,
      seed,
      seedCount,
      parallel: false,
    })
    groups.push({
      groupId: group.id,
      tables: subSchema.tables.length,
      ms: performance.now() - startedAt,
      positions: result.positions,
    })
  }

  const assembledAt = performance.now()
  const packed = packGroups({ schema, groups })
  const state = getStateFromPositions({
    schema,
    positions: packed,
    offsetReading: OffsetReading.WholeRows,
  })
  const positions = realizeState({
    state,
    tablesById: new Map(schema.tables.map((table) => [table.id, table])),
  })
  const assemblyMs = performance.now() - assembledAt
  const routedAt = performance.now()
  const evaluation = evaluateLayout({
    schema,
    positions,
    route: createLibavoidRouter(avoid),
  })
  const routeMs = performance.now() - routedAt
  const sorted = groups.map((group) => group.ms).toSorted((a, b) => b - a)
  const loads = Array.from({ length: workerCount }, () => 0)
  for (const ms of sorted) {
    const least = loads.indexOf(Math.min(...loads))
    loads[least] = (loads[least] ?? 0) + ms
  }

  return {
    groups,
    sequentialMs: sorted.reduce((sum, ms) => sum + ms, 0),
    packedMs: Math.max(...loads),
    assemblyMs,
    routeMs,
    score: evaluation.score.total,
    metrics: evaluation.metrics,
    positions,
    edges: evaluation.edges,
    schema,
  }
}

interface PackGroupsInput {
  schema: Schema
  groups: GroupRun[]
}

function packGroups({ schema, groups }: PackGroupsInput) {
  const columnCount = Math.max(1, Math.ceil(Math.sqrt(groups.length)))
  const perColumn = Math.ceil(groups.length / columnCount)
  const positions: Positions = new Map()
  let left = 0

  for (let column = 0; column < columnCount; column += 1) {
    let top = 0
    let width = 0
    for (const group of groups.slice(
      column * perColumn,
      (column + 1) * perColumn,
    )) {
      const rects = [
        ...getTableRects({
          schema: {
            ...schema,
            tables: schema.tables.filter((table) =>
              group.positions.has(table.id),
            ),
          },
          positions: group.positions,
        }).values(),
      ]
      if (rects.length === 0) continue
      const bounds = getBounds(rects)
      for (const [tableId, point] of group.positions)
        positions.set(tableId, {
          x: point.x - bounds.x + left,
          y: point.y - bounds.y + top,
        })
      top += bounds.height + groupGap
      width = Math.max(width, bounds.width)
    }
    left += width + groupGap
  }
  return positions
}

export function renderHierarchicalEstimate(
  name: string,
  estimate: HierarchicalEstimate,
) {
  const { metrics } = estimate
  return [
    `# Hierarchical first build estimate, ${name}`,
    '',
    `${estimate.groups.length} TableGroups laid out separately (inline, one optimizer run per group), packed in a grid of group boxes, read back into column state, realized and routed once. No polish or refinement across groups.`,
    '',
    `- per-group optimize, sequential: ${(estimate.sequentialMs / 1000).toFixed(1)} s; packed on ${workerCount} workers (LPT): ${(estimate.packedMs / 1000).toFixed(1)} s; largest group ${(Math.max(...estimate.groups.map((group) => group.ms)) / 1000).toFixed(1)} s`,
    `- assembly ${estimate.assemblyMs.toFixed(0)} ms, final routing + metrics ${(estimate.routeMs / 1000).toFixed(1)} s`,
    `- score ${Math.round(estimate.score)}, hard ${JSON.stringify(metrics.hard)}, crossings ${metrics.soft.crossings}, bends ${metrics.soft.bends}, length ${Math.round(metrics.soft.length)}, affinity ${metrics.soft.affinity.toFixed(1)}, ${metrics.soft.width}x${metrics.soft.height} px`,
    '',
    '| Group | Tables | Optimize s |',
    '| --- | ---: | ---: |',
    ...estimate.groups.map(
      (group) =>
        `| ${group.groupId} | ${group.tables} | ${(group.ms / 1000).toFixed(1)} |`,
    ),
  ].join('\n')
}
