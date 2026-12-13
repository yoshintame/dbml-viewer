import { z } from 'zod'

import { getGroupBox, getTableRects, type Positions } from '#src/geometry/index'
import type { RoutedEdge } from '#src/routing/index'
import type { Schema } from '#src/schema/index'

const pointSchema = z.object({ x: z.number(), y: z.number() })
const boxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})
const refEndSchema = z.object({ table: z.string(), field: z.string() })

export const layoutFileSchema = z.object({
  schema: z.string(),
  tables: z.array(boxSchema.extend({ id: z.string() })),
  groups: z.array(boxSchema.extend({ id: z.string(), name: z.string() })),
  edges: z.array(
    z.object({
      refId: z.string(),
      source: refEndSchema,
      target: refEndSchema,
      points: z.array(pointSchema),
    }),
  ),
})

export type LayoutFile = z.infer<typeof layoutFileSchema>

interface ToLayoutFileInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function toLayoutFile({
  schema,
  positions,
  edges,
}: ToLayoutFileInput): LayoutFile {
  const rectsByTable = getTableRects({ schema, positions })
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const refsById = new Map(schema.refs.map((ref) => [ref.id, ref]))
  const getFieldName = (tableId: string, fieldIndex: number) =>
    tablesById.get(tableId)?.fields[fieldIndex]?.name ?? ''

  return {
    schema: schema.name,
    tables: [...rectsByTable].map(([id, rect]) => ({ id, ...rect })),
    groups: schema.groups.flatMap((group) => {
      const box = getGroupBox({ group, rectsByTable })
      return box === undefined
        ? []
        : [{ id: group.id, name: group.name, ...box }]
    }),
    edges: edges.flatMap((edge) => {
      const ref = refsById.get(edge.refId)
      if (ref === undefined) return []
      return [
        {
          refId: edge.refId,
          source: {
            table: ref.source.tableId,
            field: getFieldName(ref.source.tableId, ref.source.fieldIndex),
          },
          target: {
            table: ref.target.tableId,
            field: getFieldName(ref.target.tableId, ref.target.fieldIndex),
          },
          points: edge.points,
        },
      ]
    }),
  }
}

export function parseLayoutFile(source: string): LayoutFile {
  return layoutFileSchema.parse(JSON.parse(source))
}

export function getPositionsFromLayoutFile(file: LayoutFile): Positions {
  return new Map(
    file.tables.map((table) => [table.id, { x: table.x, y: table.y }]),
  )
}
