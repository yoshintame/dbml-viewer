import type { Positions } from '#src/features/layout/model/geometry/index'

export interface Displacement {
  movedTables: number
  meanDistance: number
  maxDistance: number
  distanceByTable: Map<string, number>
}

interface GetDisplacementInput {
  previous: Positions
  next: Positions
}

export function getDisplacement({
  previous,
  next,
}: GetDisplacementInput): Displacement {
  const shared = [...previous].flatMap(([tableId, before]) => {
    const after = next.get(tableId)
    return after === undefined
      ? []
      : [{ tableId, dx: after.x - before.x, dy: after.y - before.y }]
  })
  if (shared.length === 0)
    return {
      movedTables: 0,
      meanDistance: 0,
      maxDistance: 0,
      distanceByTable: new Map(),
    }

  const shiftX = getMedian(shared.map(({ dx }) => dx))
  const shiftY = getMedian(shared.map(({ dy }) => dy))
  const distanceByTable = new Map(
    shared.map(
      ({ tableId, dx, dy }) =>
        [tableId, Math.abs(dx - shiftX) + Math.abs(dy - shiftY)] as const,
    ),
  )
  const distances = [...distanceByTable.values()]

  return {
    movedTables: distances.filter((distance) => distance > 1).length,
    meanDistance:
      distances.reduce((sum, distance) => sum + distance, 0) / distances.length,
    maxDistance: Math.max(...distances),
    distanceByTable,
  }
}

function getMedian(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? 0
  return sorted.length % 2 === 1
    ? upper
    : ((sorted[middle - 1] ?? upper) + upper) / 2
}
