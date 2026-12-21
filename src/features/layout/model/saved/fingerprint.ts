import {
  getEndFieldNames,
  type RefEnd,
  type Schema,
  type Table,
} from '#src/features/schema/index'
import { hashText } from '#src/shared/random/index'

import { layoutVersions, type SavedRef } from './format'

export function getSchemaFingerprint(schema: Schema) {
  const tables = schema.tables
    .map((table) => ({
      name: table.id,
      group: table.groupId ?? null,
      fields: table.fields.map((field) => [field.name, field.type]),
    }))
    .toSorted((a, b) => compareText(a.name, b.name))
  return hashText(
    JSON.stringify({
      engine: layoutVersions.engine,
      sizing: layoutVersions.sizing,
      tables,
      refs: getSchemaRefs(schema).map(({ source, target }) => ({
        source: getFingerprintEnd(source),
        target: getFingerprintEnd(target),
      })),
    }),
  )
}

export function getFieldsHash(table: Table) {
  return hashText(
    JSON.stringify(table.fields.map((field) => [field.name, field.type])),
  )
}

export function getSchemaRefs(schema: Schema): SavedRef[] {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  return sortRefs(
    schema.refs.map((ref) => ({
      source: toSavedRefEnd({ tablesById, end: ref.source }),
      target: toSavedRefEnd({ tablesById, end: ref.target }),
    })),
  )
}

interface ToSavedRefEndInput {
  tablesById: Map<string, Table>
  end: RefEnd
}

export function toSavedRefEnd({
  tablesById,
  end,
}: ToSavedRefEndInput): SavedRef['source'] {
  return {
    table: end.tableId,
    fields: getEndFieldNames({ table: tablesById.get(end.tableId), end }),
  }
}

function sortRefs(refs: SavedRef[]) {
  return refs.toSorted((a, b) => compareText(getRefKey(a), getRefKey(b)))
}

export function isSameRefs(a: SavedRef[], b: SavedRef[]) {
  return (
    JSON.stringify(sortRefs(a).map(getRefKey)) ===
    JSON.stringify(sortRefs(b).map(getRefKey))
  )
}

function getRefKey({ source, target }: SavedRef) {
  return JSON.stringify([
    source.table,
    getFieldsToken(source.fields),
    target.table,
    getFieldsToken(target.fields),
  ])
}

function getFingerprintEnd({ table, fields }: SavedRef['source']) {
  const field = getFieldsToken(fields)
  return typeof field === 'string' ? { table, field } : { table, fields }
}

function getFieldsToken(fields: string[]) {
  const [first, ...rest] = fields
  return first !== undefined && rest.length === 0 ? first : fields
}

export function compareText(a: string, b: string) {
  if (a === b) return 0
  return a < b ? -1 : 1
}
