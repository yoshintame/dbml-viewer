import { tableGeometry } from '#src/features/layout/model/geometry/index'

import type { Metrics } from './compute'

export const scoreWeights = {
  tableOverlap: 5000,
  edgeThroughTable: 2000,
  sharedSegment: 800,
  endpointOffRow: 5000,
  crossing: 200,
  bend: 20,
  lengthPerTableWidth: 12,
  areaPerTableArea: 400,
  aspectLogDeviation: 800,
  targetAspectRatio: 1.6,
  groupForeignTable: 1500,
  groupOverlap: 1500,
  affinityPerCell: 60,
}

export type ScoreWeights = typeof scoreWeights

export const cheapScoreWeights: ScoreWeights = {
  ...scoreWeights,
  edgeThroughTable: 150,
  sharedSegment: 40,
}

export interface ScoreBreakdown {
  hard: number
  crossings: number
  bends: number
  length: number
  area: number
  aspect: number
  groups: number
  affinity: number
  total: number
}

interface ScoreMetricsInput {
  metrics: Metrics
  weights?: ScoreWeights
}

export function scoreMetrics({
  metrics: { hard, soft },
  weights = scoreWeights,
}: ScoreMetricsInput): ScoreBreakdown {
  const hardScore =
    hard.tableOverlaps * weights.tableOverlap +
    hard.edgesThroughTables * weights.edgeThroughTable +
    hard.sharedSegments * weights.sharedSegment +
    hard.endpointsOffRow * weights.endpointOffRow
  const crossings = soft.crossings * weights.crossing
  const bends = soft.bends * weights.bend
  const length =
    (soft.length / tableGeometry.nominalWidth) * weights.lengthPerTableWidth
  const area =
    soft.tableArea > 0
      ? (soft.area / soft.tableArea) * weights.areaPerTableArea
      : 0
  const aspect =
    Math.abs(
      Math.log(Math.max(soft.aspectRatio, 1e-3) / weights.targetAspectRatio),
    ) * weights.aspectLogDeviation
  const groups =
    soft.groupForeignTables * weights.groupForeignTable +
    soft.groupOverlaps * weights.groupOverlap
  const affinity = soft.affinity * weights.affinityPerCell

  return {
    hard: hardScore,
    crossings,
    bends,
    length,
    area,
    aspect,
    groups,
    affinity,
    total:
      hardScore +
      crossings +
      bends +
      length +
      area +
      aspect +
      groups +
      affinity,
  }
}
