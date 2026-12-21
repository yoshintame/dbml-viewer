import { isPlainObject } from 'es-toolkit'
import { z } from 'zod'

export const layoutVersions = {
  format: 1,
  engine: 1,
  sizing: 1,
} as const

const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

const savedTableSchema = rectSchema.extend({
  group: z.string().optional(),
  fieldsHash: z.string(),
})

const savedClusterSchema = rectSchema.extend({
  id: z.string(),
  name: z.string(),
  group: z.string().optional(),
  tables: z.array(z.string()),
})

export const savedRefEndSchema = z.union([
  z.object({
    table: z.string(),
    fields: z.array(z.string()).min(1),
  }),
  z
    .object({ table: z.string(), field: z.string() })
    .transform(({ table, field }) => ({ table, fields: [field] })),
])

const savedRefSchema = z.object({
  source: savedRefEndSchema,
  target: savedRefEndSchema,
})

const savedTablesSchema = z
  .preprocess(toEntries, z.array(z.tuple([z.string(), savedTableSchema])))
  .transform((entries) => new Map(entries))

const savedGroupsSchema = z
  .preprocess(toEntries, z.array(z.tuple([z.string(), rectSchema])))
  .transform((entries) => new Map(entries))

const savedLayoutSchema = z.object({
  version: z.literal(layoutVersions.format),
  schema: z.string(),
  fingerprint: z.string(),
  engine: z.object({ layout: z.number(), sizing: z.number() }),
  seed: z.number(),
  tables: savedTablesSchema,
  groups: savedGroupsSchema,
  clusters: z.array(savedClusterSchema),
  refs: z.array(savedRefSchema),
})

export type SavedLayout = z.infer<typeof savedLayoutSchema>
export type SavedTable = z.infer<typeof savedTableSchema>
export type SavedRef = z.infer<typeof savedRefSchema>

export type SavedLayoutRead =
  | { kind: 'missing' }
  | { kind: 'found'; layout: SavedLayout }
  | { kind: 'invalid'; reason: string }
  | { kind: 'unsafe'; reason: string }

export type SavedLayoutWrite =
  | { kind: 'written' }
  | { kind: 'unsafe'; reason: string }

export function parseSavedLayout(source: string): SavedLayoutRead {
  let json: unknown
  try {
    json = JSON.parse(source)
  } catch (error) {
    return { kind: 'invalid', reason: String(error) }
  }
  const parsed = savedLayoutSchema.safeParse(json)
  return parsed.success
    ? { kind: 'found', layout: parsed.data }
    : { kind: 'invalid', reason: z.prettifyError(parsed.error) }
}

function toEntries(input: unknown) {
  return isPlainObject(input) ? Object.entries(input) : input
}

export function serializeSavedLayout(layout: SavedLayout) {
  return `${JSON.stringify(
    {
      ...layout,
      tables: Object.fromEntries(layout.tables),
      groups: Object.fromEntries(layout.groups),
    },
    null,
    2,
  )}\n`
}
