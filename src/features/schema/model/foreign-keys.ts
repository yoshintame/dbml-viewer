import { Cardinality, type Ref, type RefEnd, type Schema } from './model'
import { getEndFieldNames } from './ref-ends'

export interface ForeignKeyTarget {
  table: string
  fields: string[]
}

export function getForeignKeyTargetsByField(schema: Schema) {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const targetsByField = new Map<string, ForeignKeyTarget[]>()

  for (const ref of schema.refs) {
    const { from, to } = getForeignKeyDirection(ref)
    const toTable = tablesById.get(to.tableId)
    if (toTable === undefined) continue
    const fields = getEndFieldNames({ table: toTable, end: to })
    for (const fieldIndex of new Set(from.fieldIndexes)) {
      const key = getFieldKey({ tableId: from.tableId, fieldIndex })
      targetsByField.set(key, [
        ...(targetsByField.get(key) ?? []),
        { table: toTable.name, fields },
      ])
    }
  }

  return targetsByField
}

interface FieldKeyInput {
  tableId: string
  fieldIndex: number
}

export function getFieldKey({ tableId, fieldIndex }: FieldKeyInput) {
  return JSON.stringify([tableId, fieldIndex])
}

interface ForeignKeyDirection {
  from: RefEnd
  to: RefEnd
}

export function getForeignKeyDirection({
  source,
  target,
}: Ref): ForeignKeyDirection {
  return source.cardinality === Cardinality.One &&
    target.cardinality === Cardinality.Many
    ? { from: target, to: source }
    : { from: source, to: target }
}
