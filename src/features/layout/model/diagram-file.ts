import { z } from 'zod'

import {
  getClusterBoxes,
  getGroupBoxes,
  getTableRects,
  type Positions,
} from '#src/features/layout/model/geometry/index'
import type { RoutedEdge } from '#src/features/layout/model/routing/index'
import type { Schema } from '#src/features/schema/index'

const pointSchema = z.object({ x: z.number(), y: z.number() })
const boxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})
const refEndSchema = z.object({ table: z.string(), field: z.string() })

export const diagramFileSchema = z.object({
  schema: z.string(),
  tables: z.array(boxSchema.extend({ id: z.string() })),
  groups: z.array(boxSchema.extend({ id: z.string(), name: z.string() })),
  clusters: z
    .array(
      boxSchema.extend({
        id: z.string(),
        name: z.string(),
        groupId: z.string().optional(),
        tableIds: z.array(z.string()),
      }),
    )
    .default([]),
  edges: z.array(
    z.object({
      refId: z.string(),
      source: refEndSchema,
      target: refEndSchema,
      points: z.array(pointSchema),
    }),
  ),
})

export type DiagramFile = z.infer<typeof diagramFileSchema>

interface ToDiagramFileInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function toDiagramFile({
  schema,
  positions,
  edges,
}: ToDiagramFileInput): DiagramFile {
  const rectsByTable = getTableRects({ schema, positions })
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const refsById = new Map(schema.refs.map((ref) => [ref.id, ref]))
  const getFieldName = (tableId: string, fieldIndex: number) =>
    tablesById.get(tableId)?.fields[fieldIndex]?.name ?? ''

  return {
    schema: schema.name,
    tables: [...rectsByTable].map(([id, rect]) => ({ id, ...rect })),
    groups: getGroupBoxes({ schema, rectsByTable }).map(({ group, box }) => ({
      id: group.id,
      name: group.name,
      ...box,
    })),
    clusters: getClusterBoxes({ schema, rectsByTable }).map(
      ({ cluster, box }) => ({
        id: cluster.id,
        name: cluster.name,
        ...(cluster.groupId === undefined ? {} : { groupId: cluster.groupId }),
        tableIds: cluster.tableIds,
        ...box,
      }),
    ),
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

export function parseDiagramFile(source: string): DiagramFile {
  return diagramFileSchema.parse(JSON.parse(source))
}

export function getPositionsFromDiagramFile(file: DiagramFile): Positions {
  return new Map(
    file.tables.map((table) => [table.id, { x: table.x, y: table.y }]),
  )
}
