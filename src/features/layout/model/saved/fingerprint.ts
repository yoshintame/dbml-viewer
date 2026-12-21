import type { RefEnd, Schema, Table } from '#src/features/schema/index'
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
      refs: getSchemaRefs(schema),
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
  const getEnd = ({ tableId, fieldIndex }: RefEnd) => ({
    table: tableId,
    field: tablesById.get(tableId)?.fields[fieldIndex]?.name ?? '',
  })
  return sortRefs(
    schema.refs.map((ref) => ({
      source: getEnd(ref.source),
      target: getEnd(ref.target),
    })),
  )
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
    source.field,
    target.table,
    target.field,
  ])
}

export function compareText(a: string, b: string) {
  if (a === b) return 0
  return a < b ? -1 : 1
}
