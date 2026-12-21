import type { Cluster, Group, Schema } from '#src/features/schema/index'

import { getBounds } from './bounds'
import { type Rect, tableGeometry } from './model'

export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}

export const groupInsets: Insets = {
  top: tableGeometry.groupPadding + tableGeometry.groupHeaderHeight,
  right: tableGeometry.groupPadding,
  bottom: tableGeometry.groupPadding,
  left: tableGeometry.groupPadding,
}

export const clusterInsets: Insets = {
  top: tableGeometry.clusterPadding + tableGeometry.clusterHeaderHeight,
  right: tableGeometry.clusterPadding,
  bottom: tableGeometry.clusterPadding,
  left: tableGeometry.clusterPadding,
}

export const noInsets: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

export interface GroupBox {
  group: Group
  box: Rect
}

export interface ClusterBox {
  cluster: Cluster
  box: Rect
}

interface GetFrameBoxesInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
}

export function getClusterBoxes({
  schema,
  rectsByTable,
}: GetFrameBoxesInput): ClusterBox[] {
  return schema.clusters.flatMap((cluster) => {
    const rects = cluster.tableIds.flatMap(
      (tableId) => rectsByTable.get(tableId) ?? [],
    )
    if (rects.length === 0) return []
    return [{ cluster, box: inflate(getBounds(rects), clusterInsets) }]
  })
}

export function getGroupBoxes({
  schema,
  rectsByTable,
}: GetFrameBoxesInput): GroupBox[] {
  const clusterBoxes = getClusterBoxes({ schema, rectsByTable })
  return schema.groups.flatMap((group) => {
    const rects = [
      ...group.tableIds.flatMap((tableId) => rectsByTable.get(tableId) ?? []),
      ...clusterBoxes
        .filter(({ cluster }) => cluster.groupId === group.id)
        .map(({ box }) => box),
    ]
    if (rects.length === 0) return []
    return [{ group, box: inflate(getBounds(rects), groupInsets) }]
  })
}

function inflate(bounds: Rect, insets: Insets): Rect {
  return {
    x: bounds.x - insets.left,
    y: bounds.y - insets.top,
    width: bounds.width + insets.left + insets.right,
    height: bounds.height + insets.top + insets.bottom,
  }
}
