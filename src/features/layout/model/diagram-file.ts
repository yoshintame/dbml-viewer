import { z } from 'zod'

import {
  getClusterBoxes,
  getGroupBoxes,
  getTableRects,
  type Positions,
} from '#src/features/layout/model/geometry/index'
import type { RoutedEdge } from '#src/features/layout/model/routing/index'
import type { Schema } from '#src/features/schema/index'

import { toSavedRefEnd } from './saved/fingerprint'
import { savedRefEndSchema } from './saved/format'

const pointSchema = z.object({ x: z.number(), y: z.number() })
const boxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

const diagramFileSchema = z.object({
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
      source: savedRefEndSchema,
      target: savedRefEndSchema,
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
          source: toSavedRefEnd({ tablesById, end: ref.source }),
          target: toSavedRefEnd({ tablesById, end: ref.target }),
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
