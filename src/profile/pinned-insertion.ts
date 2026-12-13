import type { Avoid } from 'libavoid-js'
import { match } from 'ts-pattern'

import {
  type ClusterBox,
  getBounds,
  getClusterBoxes,
  getGroupBoxes,
  getRectIntersectionArea,
  getTableHeight,
  getTableRects,
  getTableWidth,
  type GroupBox,
  type Point,
  type Positions,
  type Rect,
} from '#src/geometry/index'
import {
  cheapScoreWeights,
  evaluateLayout,
  type Metrics,
} from '#src/metrics/index'
import { evaluatePositions } from '#src/optimizer/pool'
import { columnSpacing, innerSpacing, rootSpacing } from '#src/optimizer/state'
import { routeManhattan } from '#src/routing/index'
import type { Schema, Table } from '#src/schema/index'

enum Slide {
  Up = 'up',
  Down = 'down',
  Left = 'left',
  Right = 'right',
}

interface Clearance {
  x: number
  y: number
}

interface Probe {
  point: Point
  slides: Slide[]
}

const tableClearance: Clearance = {
  x: columnSpacing.columnGap,
  y: columnSpacing.tableGap,
}
const groupClearance: Clearance = {
  x: rootSpacing.macroColumnGap,
  y: rootSpacing.blockGap,
}
const clusterClearance: Clearance = {
  x: innerSpacing.macroColumnGap,
  y: innerSpacing.blockGap,
}
const maxSlideDistance = 2400
const maxSlideSteps = 400
const neighbourAnchorCount = 3
const frameAnchorCount = 4

export interface PinnedInsertion {
  positions: Positions
  total: number
  metrics: Metrics
  candidates: number
  fullEvaluations: number
  relaxedClusterFrame: boolean
  relaxedGroupFrame: boolean
}

interface InsertPinnedInput {
  schema: Schema
  base: Positions
  tableIds: string[]
  avoid: Avoid
  parallel: boolean
  shortlistSize: number | undefined
}

export async function insertPinned({
  schema,
  base,
  tableIds,
  avoid,
  parallel,
  shortlistSize,
}: InsertPinnedInput): Promise<PinnedInsertion> {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  let positions: Positions = new Map(base)
  let best: { total: number; metrics: Metrics } | undefined
  let candidates = 0
  let fullEvaluations = 0
  let relaxedClusterFrame = false
  let relaxedGroupFrame = false

  for (const tableId of tableIds) {
    const table = tablesById.get(tableId)
    if (table === undefined) throw new Error(`Unknown table ${tableId}`)
    const placedSchema = getPlacedSchema({
      schema,
      tableIds: new Set([...positions.keys(), tableId]),
    })
    const current = positions
    const spots = getPinnedCandidates({
      schema: placedSchema,
      positions: current,
      table,
    })
    const layouts = spots.points
      .map((point) => new Map(current).set(tableId, point))
      .filter((layout) => getMovedTables({ base, positions: layout }) === 0)
    if (layouts.length === 0)
      throw new Error(`No free spot for ${tableId} next to the pinned tables`)
    const shortlisted =
      shortlistSize === undefined
        ? layouts
        : shortlistByCheapScore({
            schema: placedSchema,
            layouts,
            keep: shortlistSize,
          })
    const scores = await evaluatePositions({
      schema: placedSchema,
      layouts: shortlisted,
      avoid,
      parallel,
    })
    const bestIndex = scores.reduce(
      (leader, score, index) =>
        score.total < (scores[leader]?.total ?? Infinity) ? index : leader,
      0,
    )
    const layout = shortlisted[bestIndex]
    best = scores[bestIndex]
    if (layout === undefined) throw new Error(`No layout for ${tableId}`)
    positions = layout
    candidates += layouts.length
    fullEvaluations += shortlisted.length
    relaxedClusterFrame = relaxedClusterFrame ? true : spots.relaxedClusterFrame
    relaxedGroupFrame = relaxedGroupFrame ? true : spots.relaxedGroupFrame
  }

  if (best === undefined) throw new Error('No table to insert')
  const movedTables = getMovedTables({ base, positions })
  if (movedTables !== 0)
    throw new Error(`Pinned insertion moved ${movedTables} existing tables`)
  return {
    positions,
    total: best.total,
    metrics: best.metrics,
    candidates,
    fullEvaluations,
    relaxedClusterFrame,
    relaxedGroupFrame,
  }
}

interface GetMovedTablesInput {
  base: Positions
  positions: Positions
}

export function getMovedTables({ base, positions }: GetMovedTablesInput) {
  return [...base].filter(([tableId, before]) => {
    const after = positions.get(tableId)
    const isSame = after?.x === before.x ? after.y === before.y : false
    return !isSame
  }).length
}

interface GetPlacedSchemaInput {
  schema: Schema
  tableIds: Set<string>
}

function getPlacedSchema({ schema, tableIds }: GetPlacedSchemaInput): Schema {
  return {
    ...schema,
    tables: schema.tables.filter((table) => tableIds.has(table.id)),
    refs: schema.refs.filter((ref) =>
      [ref.source.tableId, ref.target.tableId].every((tableId) =>
        tableIds.has(tableId),
      ),
    ),
    groups: schema.groups.map((group) => ({
      ...group,
      tableIds: group.tableIds.filter((tableId) => tableIds.has(tableId)),
    })),
    clusters: schema.clusters
      .map((cluster) => ({
        ...cluster,
        tableIds: cluster.tableIds.filter((tableId) => tableIds.has(tableId)),
      }))
      .filter((cluster) => cluster.tableIds.length > 0),
  }
}

interface ShortlistByCheapScoreInput {
  schema: Schema
  layouts: Positions[]
  keep: number
}

function shortlistByCheapScore({
  schema,
  layouts,
  keep,
}: ShortlistByCheapScoreInput) {
  return layouts
    .map((positions, index) => ({
      positions,
      index,
      cheap: evaluateLayout({
        schema,
        positions,
        route: routeManhattan,
        weights: cheapScoreWeights,
      }).score.total,
    }))
    .toSorted((a, b) => a.cheap - b.cheap || a.index - b.index)
    .slice(0, keep)
    .map(({ positions }) => positions)
}

interface GetPinnedCandidatesInput {
  schema: Schema
  positions: Positions
  table: Table
}

interface PinnedCandidates {
  points: Point[]
  relaxedClusterFrame: boolean
  relaxedGroupFrame: boolean
}

export function getPinnedCandidates({
  schema,
  positions,
  table,
}: GetPinnedCandidatesInput): PinnedCandidates {
  const others = getPlacedSchema({
    schema,
    tableIds: new Set(
      schema.tables
        .map(({ id }) => id)
        .filter((tableId) => tableId !== table.id),
    ),
  })
  const rectsByTable = getTableRects({ schema: others, positions })
  const groupBoxes = getGroupBoxes({ schema: others, rectsByTable })
  const clusterBoxes = getClusterBoxes({ schema: others, rectsByTable })
  const clusterId = schema.clusters.find((cluster) =>
    cluster.tableIds.includes(table.id),
  )?.id
  const size = { width: getTableWidth(table), height: getTableHeight(table) }
  const obstacles = [
    ...[...rectsByTable.values()].map((rect) => inflate(rect, tableClearance)),
    ...groupBoxes
      .filter(({ group }) => group.id !== table.groupId)
      .map(({ box }) => inflate(box, groupClearance)),
    ...clusterBoxes
      .filter(({ cluster }) => cluster.id !== clusterId)
      .map(({ box }) => inflate(box, clusterClearance)),
  ]

  const anchors = getAnchors({ schema, table, clusterId, rectsByTable })
  const frameMembers = getFrameMemberIds({ schema, table, clusterId }).flatMap(
    (tableId) => rectsByTable.get(tableId) ?? [],
  )
  const anchorRects = [
    ...anchors,
    ...(frameMembers.length === 0 ? [] : [getBounds(frameMembers)]),
  ]
  const fallbackRects = [
    getBounds([
      ...rectsByTable.values(),
      ...groupBoxes.map(({ box }) => box),
      ...clusterBoxes.map(({ box }) => box),
    ]),
  ]

  const anchorProbes = anchorRects.flatMap((rect) =>
    getProbes({ anchor: rect, size }),
  )
  const fallbackProbes = fallbackRects.flatMap((rect) =>
    getProbes({ anchor: rect, size }),
  )
  const tiers = [
    { probes: anchorProbes, checkCluster: true, checkGroup: true },
    { probes: fallbackProbes, checkCluster: true, checkGroup: true },
    { probes: anchorProbes, checkCluster: false, checkGroup: true },
    { probes: fallbackProbes, checkCluster: false, checkGroup: true },
    { probes: anchorProbes, checkCluster: false, checkGroup: false },
    { probes: fallbackProbes, checkCluster: false, checkGroup: false },
  ]
  for (const { probes, checkCluster, checkGroup } of tiers) {
    const points = getFreePoints({ probes, obstacles, size }).filter((point) =>
      isFramePlacementValid({
        schema,
        positions: new Map(positions).set(table.id, point),
        table,
        clusterId: checkCluster ? clusterId : undefined,
        checkGroup,
        originalGroupBoxes: groupBoxes,
        originalClusterBoxes: clusterBoxes,
      }),
    )
    if (points.length > 0)
      return {
        points,
        relaxedClusterFrame: clusterId === undefined ? false : !checkCluster,
        relaxedGroupFrame: table.groupId === undefined ? false : !checkGroup,
      }
  }
  return { points: [], relaxedClusterFrame: false, relaxedGroupFrame: false }
}

interface GetAnchorsInput {
  schema: Schema
  table: Table
  clusterId: string | undefined
  rectsByTable: Map<string, Rect>
}

function getAnchors({
  schema,
  table,
  clusterId,
  rectsByTable,
}: GetAnchorsInput) {
  const neighbourIds = getNeighbourIds({ schema, table }).filter((tableId) =>
    rectsByTable.has(tableId),
  )
  const closest = neighbourIds.slice(0, neighbourAnchorCount)
  const focus = rectsByTable.get(closest[0] ?? '')
  const frameIds = getFrameMemberIds({ schema, table, clusterId })
    .filter((tableId) => !closest.includes(tableId))
    .flatMap((tableId) => {
      const rect = rectsByTable.get(tableId)
      return rect === undefined ? [] : [{ tableId, rect }]
    })
    .map(({ tableId, rect }, index) => ({
      tableId,
      index,
      distance: focus === undefined ? 0 : getCenterDistance(rect, focus),
    }))
    .toSorted((a, b) => a.distance - b.distance || a.index - b.index)
    .slice(0, frameAnchorCount)
    .map(({ tableId }) => tableId)
  return [...closest, ...frameIds].flatMap(
    (tableId) => rectsByTable.get(tableId) ?? [],
  )
}

interface GetNeighbourIdsInput {
  schema: Schema
  table: Table
}

function getNeighbourIds({ schema, table }: GetNeighbourIdsInput) {
  const countByTable = new Map<string, number>()
  for (const ref of schema.refs) {
    const otherId =
      ref.source.tableId === table.id
        ? ref.target.tableId
        : ref.target.tableId === table.id
          ? ref.source.tableId
          : table.id
    if (otherId === table.id) continue
    countByTable.set(otherId, (countByTable.get(otherId) ?? 0) + 1)
  }
  const orderById = new Map(schema.tables.map(({ id }, index) => [id, index]))
  return [...countByTable]
    .toSorted(
      ([aId, a], [bId, b]) =>
        b - a || (orderById.get(aId) ?? 0) - (orderById.get(bId) ?? 0),
    )
    .map(([tableId]) => tableId)
}

interface GetFrameMemberIdsInput {
  schema: Schema
  table: Table
  clusterId: string | undefined
}

function getFrameMemberIds({
  schema,
  table,
  clusterId,
}: GetFrameMemberIdsInput) {
  const cluster = schema.clusters.find(({ id }) => id === clusterId)
  const group = schema.groups.find(({ id }) => id === table.groupId)
  return (cluster?.tableIds ?? group?.tableIds ?? []).filter(
    (tableId) => tableId !== table.id,
  )
}

interface Size {
  width: number
  height: number
}

interface GetProbesInput {
  anchor: Rect
  size: Size
}

function getProbes({ anchor, size }: GetProbesInput): Probe[] {
  return [
    {
      point: { x: anchor.x + anchor.width + tableClearance.x, y: anchor.y },
      slides: [Slide.Down, Slide.Up],
    },
    {
      point: { x: anchor.x - tableClearance.x - size.width, y: anchor.y },
      slides: [Slide.Down, Slide.Up],
    },
    {
      point: { x: anchor.x, y: anchor.y + anchor.height + tableClearance.y },
      slides: [Slide.Down, Slide.Right, Slide.Left],
    },
    {
      point: { x: anchor.x, y: anchor.y - tableClearance.y - size.height },
      slides: [Slide.Up, Slide.Right, Slide.Left],
    },
  ]
}

interface GetFreePointsInput {
  probes: Probe[]
  obstacles: Rect[]
  size: Size
}

function getFreePoints({ probes, obstacles, size }: GetFreePointsInput) {
  const seen = new Set<string>()
  return probes
    .flatMap(({ point, slides }) =>
      slides.flatMap((slide) => {
        const free = slideToFreeSpot({ start: point, slide, obstacles, size })
        return free === undefined ? [] : [free]
      }),
    )
    .filter((point) => {
      const key = `${point.x},${point.y}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

interface SlideToFreeSpotInput {
  start: Point
  slide: Slide
  obstacles: Rect[]
  size: Size
}

function slideToFreeSpot({
  start,
  slide,
  obstacles,
  size,
}: SlideToFreeSpotInput) {
  let point = start
  for (let step = 0; step < maxSlideSteps; step += 1) {
    const rect = { ...point, ...size }
    const hits = obstacles.filter(
      (obstacle) => getRectIntersectionArea(rect, obstacle) > 0,
    )
    if (hits.length === 0) return point
    point = match(slide)
      .with(Slide.Down, () => ({
        x: point.x,
        y: Math.max(...hits.map((hit) => hit.y + hit.height)),
      }))
      .with(Slide.Up, () => ({
        x: point.x,
        y: Math.min(...hits.map((hit) => hit.y)) - size.height,
      }))
      .with(Slide.Right, () => ({
        x: Math.max(...hits.map((hit) => hit.x + hit.width)),
        y: point.y,
      }))
      .with(Slide.Left, () => ({
        x: Math.min(...hits.map((hit) => hit.x)) - size.width,
        y: point.y,
      }))
      .exhaustive()
    if (
      Math.abs(point.x - start.x) + Math.abs(point.y - start.y) >
      maxSlideDistance
    )
      return undefined
  }
  return undefined
}

interface IsFramePlacementValidInput {
  schema: Schema
  positions: Positions
  table: Table
  clusterId: string | undefined
  checkGroup: boolean
  originalGroupBoxes: GroupBox[]
  originalClusterBoxes: ClusterBox[]
}

function isFramePlacementValid({
  schema,
  positions,
  table,
  clusterId,
  checkGroup,
  originalGroupBoxes,
  originalClusterBoxes,
}: IsFramePlacementValidInput) {
  const rectsByTable = getTableRects({ schema, positions })
  const groupBoxes = getGroupBoxes({ schema, rectsByTable })
  const clusterBoxes = getClusterBoxes({ schema, rectsByTable })
  const grownGroup = checkGroup
    ? groupBoxes.find(({ group }) => group.id === table.groupId)
    : undefined
  const grownCluster = clusterBoxes.find(
    ({ cluster }) => cluster.id === clusterId,
  )
  const checks: FrameCheck[] = [
    ...(grownGroup === undefined
      ? []
      : [
          {
            box: grownGroup.box,
            originalBox: originalGroupBoxes.find(
              ({ group }) => group.id === grownGroup.group.id,
            )?.box,
            foreignRects: getGroupForeignRects({
              grown: grownGroup,
              groupBoxes,
              clusterBoxes,
              rectsByTable,
            }),
          },
        ]),
    ...(grownCluster === undefined
      ? []
      : [
          {
            box: grownCluster.box,
            originalBox: originalClusterBoxes.find(
              ({ cluster }) => cluster.id === grownCluster.cluster.id,
            )?.box,
            foreignRects: getClusterForeignRects({
              grown: grownCluster,
              groupBoxes,
              clusterBoxes,
              rectsByTable,
            }),
          },
        ]),
  ]
  return checks.every(
    ({ box, originalBox, foreignRects }) =>
      countIntersecting({ box, rects: foreignRects }) ===
      (originalBox === undefined
        ? 0
        : countIntersecting({ box: originalBox, rects: foreignRects })),
  )
}

interface FrameCheck {
  box: Rect
  originalBox: Rect | undefined
  foreignRects: Rect[]
}

interface CountIntersectingInput {
  box: Rect
  rects: Rect[]
}

function countIntersecting({ box, rects }: CountIntersectingInput) {
  return rects.filter((rect) => getRectIntersectionArea(box, rect) > 0).length
}

interface GetGroupForeignRectsInput {
  grown: GroupBox
  groupBoxes: GroupBox[]
  clusterBoxes: ClusterBox[]
  rectsByTable: Map<string, Rect>
}

function getGroupForeignRects({
  grown,
  groupBoxes,
  clusterBoxes,
  rectsByTable,
}: GetGroupForeignRectsInput) {
  const memberIds = new Set(grown.group.tableIds)
  return [
    ...[...rectsByTable]
      .filter(([tableId]) => !memberIds.has(tableId))
      .map(([, rect]) => inflate(rect, groupClearance)),
    ...groupBoxes
      .filter(({ group }) => group.id !== grown.group.id)
      .map(({ box }) => inflate(box, groupClearance)),
    ...clusterBoxes
      .filter(({ cluster }) => cluster.groupId !== grown.group.id)
      .map(({ box }) => inflate(box, groupClearance)),
  ]
}

interface GetClusterForeignRectsInput {
  grown: ClusterBox
  groupBoxes: GroupBox[]
  clusterBoxes: ClusterBox[]
  rectsByTable: Map<string, Rect>
}

function getClusterForeignRects({
  grown,
  groupBoxes,
  clusterBoxes,
  rectsByTable,
}: GetClusterForeignRectsInput) {
  const memberIds = new Set(grown.cluster.tableIds)
  const clearance =
    grown.cluster.groupId === undefined ? groupClearance : clusterClearance
  return [
    ...[...rectsByTable]
      .filter(([tableId]) => !memberIds.has(tableId))
      .map(([, rect]) => inflate(rect, clearance)),
    ...groupBoxes
      .filter(({ group }) => group.id !== grown.cluster.groupId)
      .map(({ box }) => inflate(box, clearance)),
    ...clusterBoxes
      .filter(({ cluster }) => cluster.id !== grown.cluster.id)
      .map(({ box }) => inflate(box, clearance)),
  ]
}

function inflate(rect: Rect, clearance: Clearance): Rect {
  return {
    x: rect.x - clearance.x,
    y: rect.y - clearance.y,
    width: rect.width + 2 * clearance.x,
    height: rect.height + 2 * clearance.y,
  }
}

function getCenterDistance(a: Rect, b: Rect) {
  return (
    Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)) +
    Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))
  )
}
