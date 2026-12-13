import type { Group, Schema } from '#src/schema/index'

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

const noInsets: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

export function getBlockInsets(groupId: string | undefined): Insets {
  return groupId === undefined ? noInsets : groupInsets
}

export interface GroupBox {
  group: Group
  box: Rect
}

interface GetGroupBoxesInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
}

export function getGroupBoxes({
  schema,
  rectsByTable,
}: GetGroupBoxesInput): GroupBox[] {
  return schema.groups.flatMap((group) => {
    const rects = group.tableIds.flatMap(
      (tableId) => rectsByTable.get(tableId) ?? [],
    )
    if (rects.length === 0) return []
    const bounds = getBounds(rects)
    return [
      {
        group,
        box: {
          x: bounds.x - groupInsets.left,
          y: bounds.y - groupInsets.top,
          width: bounds.width + groupInsets.left + groupInsets.right,
          height: bounds.height + groupInsets.top + groupInsets.bottom,
        },
      },
    ]
  })
}
