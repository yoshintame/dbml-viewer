import { Cardinality, type Ref, type RefEnd, type Schema } from './model'

export interface ForeignKeyTarget {
  table: string
  field: string
}

export function getForeignKeyTargetsByField(schema: Schema) {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const targetsByField = new Map<string, ForeignKeyTarget[]>()

  for (const ref of schema.refs) {
    const { from, to } = getForeignKeyDirection(ref)
    const toTable = tablesById.get(to.tableId)
    const toField = toTable?.fields[to.fieldIndex]
    if (toTable === undefined || toField === undefined) continue
    const key = getFieldKey({
      tableId: from.tableId,
      fieldIndex: from.fieldIndex,
    })
    targetsByField.set(key, [
      ...(targetsByField.get(key) ?? []),
      { table: toTable.name, field: toField.name },
    ])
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
