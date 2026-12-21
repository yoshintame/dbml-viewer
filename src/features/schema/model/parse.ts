import { Parser } from '@dbml/core'
import { match } from 'ts-pattern'
import { z } from 'zod'

import {
  Cardinality,
  type Field,
  type Group,
  type Ref,
  type RefEnd,
  type Schema,
  type Table,
} from './model'

interface ParseDbmlInput {
  name: string
  source: string
}

export function parseDbml({ name, source }: ParseDbmlInput): Schema {
  const database = new Parser().parse(source, 'dbmlv2')
  const dbmlTables = database.schemas.flatMap((schema) => schema.tables)
  const groupIdByTableId = new Map<string, string>()

  const groups: Group[] = database.schemas
    .flatMap((schema) => schema.tableGroups)
    .map((group) => {
      const tableIds = group.tables.map((table) =>
        getTableId({ schemaName: table.schema.name, tableName: table.name }),
      )
      for (const tableId of tableIds) groupIdByTableId.set(tableId, group.name)
      return {
        id: group.name,
        name: group.name,
        tableIds,
        color: getColor(group.color),
        note: getNote(group.note),
      }
    })

  const tables: Table[] = dbmlTables.map((table) => {
    const id = getTableId({
      schemaName: table.schema.name,
      tableName: table.name,
    })
    return {
      id,
      name: id,
      fields: table.fields.map((field) => getField(field)),
      groupId: groupIdByTableId.get(id),
      headerColor: getColor(table.headerColor),
      note: getNote(table.note),
    }
  })

  const tablesById = new Map(tables.map((table) => [table.id, table]))

  const refs: Ref[] = database.schemas
    .flatMap((schema) => schema.refs)
    .flatMap((ref, index) => {
      const [first, second] = ref.endpoints
      if (first === undefined || second === undefined) return []
      const source = getRefEnd({ endpoint: first, tablesById })
      const target = getRefEnd({ endpoint: second, tablesById })
      return [{ id: `ref-${index}`, source, target }]
    })

  return { name, tables, refs, groups, clusters: [] }
}

interface TableIdInput {
  schemaName: string | null
  tableName: string
}

export function getTableId({ schemaName, tableName }: TableIdInput) {
  return schemaName === null || schemaName === 'public'
    ? tableName
    : `${schemaName}.${tableName}`
}

interface EndpointLike {
  schemaName: string | null
  tableName: string
  fieldNames: string[]
  relation: unknown
}

interface GetRefEndInput {
  endpoint: EndpointLike
  tablesById: Map<string, Table>
}

function getRefEnd({ endpoint, tablesById }: GetRefEndInput): RefEnd {
  const tableId = getTableId({
    schemaName: endpoint.schemaName,
    tableName: endpoint.tableName,
  })
  const table = tablesById.get(tableId)
  if (table === undefined)
    throw new Error(`Ref points at unknown table ${tableId}`)
  const fieldIndexes = endpoint.fieldNames.map((fieldName) => {
    const fieldIndex = table.fields.findIndex(
      (field) => field.name === fieldName,
    )
    if (fieldIndex < 0)
      throw new Error(`Ref points at unknown field ${tableId}.${fieldName}`)
    return fieldIndex
  })
  if (fieldIndexes.length === 0)
    throw new Error(`Ref points at no field of ${tableId}`)
  const cardinality = match(endpoint.relation)
    .with('*', () => Cardinality.Many)
    .otherwise(() => Cardinality.One)
  return { tableId, fieldIndexes, cardinality }
}

const fieldTypeSchema = z.object({ type_name: z.string() })

const dbmlFieldSchema = z.object({
  name: z.string(),
  type: fieldTypeSchema,
  pk: z.boolean().nullish(),
  not_null: z.boolean().nullish(),
  unique: z.boolean().nullish(),
  increment: z.boolean().nullish(),
  dbdefault: z
    .object({
      type: z.string(),
      value: z.union([z.string(), z.number(), z.boolean()]),
    })
    .nullish(),
  note: z.string().nullish(),
})

function getField(field: unknown): Field {
  const parsed = dbmlFieldSchema.parse(field)
  return {
    name: parsed.name,
    type: parsed.type.type_name,
    isPrimaryKey: parsed.pk === true,
    isNotNull: parsed.not_null === true,
    isUnique: parsed.unique === true,
    isIncrement: parsed.increment === true,
    defaultValue:
      parsed.dbdefault === null || parsed.dbdefault === undefined
        ? undefined
        : getDefaultValueText(parsed.dbdefault),
    note: getNote(parsed.note),
  }
}

interface DefaultValue {
  type: string
  value: string | number | boolean
}

function getDefaultValueText({ type, value }: DefaultValue) {
  return match(type)
    .with('string', () => `'${String(value)}'`)
    .with('expression', () => `\`${String(value)}\``)
    .otherwise(() => String(value))
}

function getNote(note: unknown) {
  if (typeof note !== 'string') return undefined
  const trimmed = note.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

function getColor(color: unknown) {
  return typeof color === 'string' ? color : undefined
}
