import { z } from 'zod'

import type { Positions } from '#src/features/layout/index'
import { getTableId, type Schema } from '#src/features/schema/index'

const dbdiagramSchema = z.object({
  defaultView: z.object({
    tablePositions: z.array(
      z.object({
        name: z.string(),
        schemaName: z.string().nullable(),
        x: z.number(),
        y: z.number(),
      }),
    ),
  }),
})

interface GetHandPositionsInput {
  schema: Schema
  dbdiagramSource: string
}

export function getHandPositions({
  schema,
  dbdiagramSource,
}: GetHandPositionsInput): Positions {
  const document = dbdiagramSchema.parse(JSON.parse(dbdiagramSource))
  const positionsByTable: Positions = new Map(
    document.defaultView.tablePositions.map((position) => [
      getTableId({ schemaName: position.schemaName, tableName: position.name }),
      { x: position.x, y: position.y },
    ]),
  )

  const missing = schema.tables
    .filter((table) => !positionsByTable.has(table.id))
    .map((table) => table.id)
  if (missing.length > 0)
    throw new Error(`Hand layout lacks positions for ${missing.join(', ')}`)

  return new Map(
    schema.tables.map((table) => [
      table.id,
      positionsByTable.get(table.id) ?? { x: 0, y: 0 },
    ]),
  )
}
