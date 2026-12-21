import {
  getClusterBoxes,
  getGroupBoxes,
  getRectIntersectionArea,
  type Rect,
} from '#src/features/layout/model/geometry/index'
import { inflate } from '#src/features/layout/model/pinned/index'
import { routingConfig } from '#src/features/layout/model/routing/index'
import type { Schema } from '#src/features/schema/index'

const resizeClearance = {
  x: 2 * routingConfig.shapeBufferDistance,
  y: 2 * routingConfig.shapeBufferDistance,
}

export interface Size {
  width: number
  height: number
}

export type ResizeMove =
  | { kind: 'in-place' }
  | { kind: 'shift-tail'; dy: number; tableIds: string[] }
  | { kind: 'replace' }

interface ResolveResizeInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
  tableId: string
  size: Size
}

interface ResolvedResize {
  move: ResizeMove
  rectsByTable: Map<string, Rect>
}

export function resolveResize({
  schema,
  rectsByTable,
  tableId,
  size,
}: ResolveResizeInput): ResolvedResize {
  const before = rectsByTable.get(tableId)
  if (before === undefined) return { move: { kind: 'replace' }, rectsByTable }
  const resized = new Map(rectsByTable).set(tableId, { ...before, ...size })
  if (
    !hasNewConflicts({
      schema,
      before: rectsByTable,
      after: resized,
      movedIds: [tableId],
    })
  )
    return { move: { kind: 'in-place' }, rectsByTable: resized }

  const dy = size.height - before.height
  const tailIds =
    dy > 0 ? getColumnTailIds({ schema, rectsByTable, tableId }) : []
  const shifted = new Map(resized)
  for (const tailId of tailIds) {
    const rect = shifted.get(tailId)
    if (rect !== undefined) shifted.set(tailId, { ...rect, y: rect.y + dy })
  }
  const isShiftFree =
    tailIds.length === 0
      ? false
      : !hasNewConflicts({
          schema,
          before: rectsByTable,
          after: shifted,
          movedIds: [tableId, ...tailIds],
        })
  if (isShiftFree)
    return {
      move: { kind: 'shift-tail', dy, tableIds: tailIds },
      rectsByTable: shifted,
    }

  const withoutTable = new Map(rectsByTable)
  withoutTable.delete(tableId)
  return { move: { kind: 'replace' }, rectsByTable: withoutTable }
}

interface GetColumnTailIdsInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
  tableId: string
}

function getColumnTailIds({
  schema,
  rectsByTable,
  tableId,
}: GetColumnTailIdsInput) {
  const rect = rectsByTable.get(tableId)
  if (rect === undefined) return []
  const frameOf = getFrameKeys(schema)
  const frame = frameOf.get(tableId)
  return schema.tables
    .map((table) => table.id)
    .filter((otherId) => {
      const other = rectsByTable.get(otherId)
      if (other === undefined) return false
      const isOwnFrame = frameOf.get(otherId) === frame
      const isBelow = other.y >= rect.y + rect.height
      const sharesColumn =
        other.x < rect.x + rect.width ? other.x + other.width > rect.x : false
      return [otherId !== tableId, isOwnFrame, isBelow, sharesColumn].every(
        Boolean,
      )
    })
}

function getFrameKeys(schema: Schema) {
  const clusterOf = new Map(
    schema.clusters.flatMap((cluster) =>
      cluster.tableIds.map((tableId) => [tableId, cluster.id] as const),
    ),
  )
  return new Map(
    schema.tables.map((table) => [
      table.id,
      `${table.groupId ?? ''}\n${clusterOf.get(table.id) ?? ''}`,
    ]),
  )
}

interface HasNewConflictsInput {
  schema: Schema
  before: Map<string, Rect>
  after: Map<string, Rect>
  movedIds: string[]
}

function hasNewConflicts({
  schema,
  before,
  after,
  movedIds,
}: HasNewConflictsInput) {
  const moved = new Set(movedIds)
  const isCrowded = movedIds.some((movedId) => {
    const rectAfter = after.get(movedId)
    const rectBefore = before.get(movedId)
    if (rectAfter === undefined) return false
    return [...after].some(([otherId, other]) => {
      if (moved.has(otherId)) return false
      const previous = before.get(otherId) ?? other
      return (
        getClearanceOverlap(rectAfter, other) >
        (rectBefore === undefined
          ? 0
          : getClearanceOverlap(rectBefore, previous))
      )
    })
  })
  if (isCrowded) return true
  return (
    countFrameViolations({ schema, rectsByTable: after }) >
    countFrameViolations({ schema, rectsByTable: before })
  )
}

function getClearanceOverlap(rect: Rect, other: Rect) {
  return getRectIntersectionArea(rect, inflate(other, resizeClearance))
}

interface CountFrameViolationsInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
}

function countFrameViolations({
  schema,
  rectsByTable,
}: CountFrameViolationsInput) {
  const groupBoxes = getGroupBoxes({ schema, rectsByTable })
  const clusterBoxes = getClusterBoxes({ schema, rectsByTable })
  const frames = [
    ...groupBoxes.map(({ group, box }) => ({
      box,
      memberIds: new Set(group.tableIds),
    })),
    ...clusterBoxes.map(({ cluster, box }) => ({
      box,
      memberIds: new Set(cluster.tableIds),
    })),
  ]
  const foreignTables = frames.reduce(
    (sum, { box, memberIds }) =>
      sum +
      [...rectsByTable].filter(([tableId, rect]) =>
        memberIds.has(tableId) ? false : getRectIntersectionArea(box, rect) > 0,
      ).length,
    0,
  )
  return (
    foreignTables +
    countOverlappingPairs(groupBoxes.map(({ box }) => box)) +
    countOverlappingPairs(clusterBoxes.map(({ box }) => box))
  )
}

function countOverlappingPairs(boxes: Rect[]) {
  return boxes.reduce(
    (sum, box, index) =>
      sum +
      boxes
        .slice(index + 1)
        .filter((other) => getRectIntersectionArea(box, other) > 0).length,
    0,
  )
}
