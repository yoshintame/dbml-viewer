import { match } from 'ts-pattern'

import {
  Cardinality,
  type Field,
  type Ref,
  type Schema,
  type Table,
} from '#src/features/schema/index'

export enum SchemaEdit {
  AddTable = 'add-table',
  AddRef = 'add-ref',
  RenameField = 'rename-field',
  DeleteField = 'delete-field',
}

interface ApplySchemaEditInput {
  schema: Schema
  edit: SchemaEdit
}

export function applySchemaEdit({
  schema,
  edit,
}: ApplySchemaEditInput): Schema {
  return match(edit)
    .with(SchemaEdit.AddTable, () => addTable(schema))
    .with(SchemaEdit.AddRef, () => addRef(schema))
    .with(SchemaEdit.RenameField, () => renameField(schema))
    .with(SchemaEdit.DeleteField, () => deleteField(schema))
    .exhaustive()
}

function getMostReferencedTable(schema: Schema) {
  const countByTable = new Map<string, number>()
  for (const ref of schema.refs)
    countByTable.set(
      ref.target.tableId,
      (countByTable.get(ref.target.tableId) ?? 0) + 1,
    )
  const [tableId] = [...countByTable].toSorted(([aId, a], [bId, b]) =>
    b === a ? aId.localeCompare(bId) : b - a,
  )[0] ?? [schema.tables[0]?.id]
  const table = schema.tables.find((candidate) => candidate.id === tableId)
  if (table === undefined) throw new Error('Schema has no tables')
  return table
}

function addTable(schema: Schema): Schema {
  const hub = getMostReferencedTable(schema)
  const pkIndex = Math.max(
    0,
    hub.fields.findIndex((field) => field.isPrimaryKey),
  )
  const table: Table = {
    id: 'edit_audit_event',
    name: 'edit_audit_event',
    fields: [
      getAddedField({ name: 'id', type: 'bigint', isPrimaryKey: true }),
      getAddedField({ name: 'subject_id', type: 'bigint' }),
      getAddedField({ name: 'payload', type: 'jsonb' }),
      getAddedField({ name: 'created_at', type: 'timestamptz' }),
    ],
    groupId: hub.groupId,
    headerColor: undefined,
    note: undefined,
  }
  const ref: Ref = {
    id: 'ref-edit-added-table',
    source: {
      tableId: table.id,
      fieldIndexes: [1],
      cardinality: Cardinality.Many,
    },
    target: {
      tableId: hub.id,
      fieldIndexes: [pkIndex],
      cardinality: Cardinality.One,
    },
  }
  return {
    ...schema,
    tables: [...schema.tables, table],
    refs: [...schema.refs, ref],
    groups: schema.groups.map((group) =>
      group.id === table.groupId
        ? { ...group, tableIds: [...group.tableIds, table.id] }
        : group,
    ),
  }
}

function addRef(schema: Schema): Schema {
  const hub = getMostReferencedTable(schema)
  const pkIndex = Math.max(
    0,
    hub.fields.findIndex((field) => field.isPrimaryKey),
  )
  const connected = new Set(
    schema.refs.flatMap((ref) =>
      ref.target.tableId === hub.id
        ? [ref.source.tableId]
        : ref.source.tableId === hub.id
          ? [ref.target.tableId]
          : [],
    ),
  )
  const source = schema.tables.find((table) =>
    table.id === hub.id ? false : !connected.has(table.id),
  )
  if (source === undefined) return schema
  const ref: Ref = {
    id: 'ref-edit-added-ref',
    source: {
      tableId: source.id,
      fieldIndexes: [source.fields.length - 1],
      cardinality: Cardinality.Many,
    },
    target: {
      tableId: hub.id,
      fieldIndexes: [pkIndex],
      cardinality: Cardinality.One,
    },
  }
  return { ...schema, refs: [...schema.refs, ref] }
}

interface GetAddedFieldInput {
  name: string
  type: string
  isPrimaryKey?: boolean
}

function getAddedField({
  name,
  type,
  isPrimaryKey = false,
}: GetAddedFieldInput): Field {
  return {
    name,
    type,
    isPrimaryKey,
    isNotNull: false,
    isUnique: false,
    isIncrement: false,
    defaultValue: undefined,
    note: undefined,
  }
}

function getLargestTable(schema: Schema) {
  const table = schema.tables.toSorted((a, b) =>
    b.fields.length === a.fields.length
      ? a.id.localeCompare(b.id)
      : b.fields.length - a.fields.length,
  )[0]
  if (table === undefined) throw new Error('Schema has no tables')
  return table
}

function renameField(schema: Schema): Schema {
  const target = getLargestTable(schema)
  const fieldIndex = Math.max(
    0,
    target.fields.findIndex((field) => !field.isPrimaryKey),
  )
  return {
    ...schema,
    tables: schema.tables.map((table) =>
      table.id === target.id
        ? {
            ...table,
            fields: table.fields.map((field, index) =>
              index === fieldIndex
                ? { ...field, name: `${field.name}_renamed` }
                : field,
            ),
          }
        : table,
    ),
  }
}

function deleteField(schema: Schema): Schema {
  const target = getLargestTable(schema)
  const usedIndexes = new Set(
    schema.refs.flatMap((ref) =>
      [ref.source, ref.target]
        .filter((end) => end.tableId === target.id)
        .flatMap((end) => end.fieldIndexes),
    ),
  )
  const fieldIndex = target.fields.findIndex((field, index) =>
    field.isPrimaryKey ? false : !usedIndexes.has(index),
  )
  if (fieldIndex < 0) return schema

  const shift = (end: Ref['source']) =>
    end.tableId === target.id
      ? {
          ...end,
          fieldIndexes: end.fieldIndexes.map((index) =>
            index > fieldIndex ? index - 1 : index,
          ),
        }
      : end
  return {
    ...schema,
    tables: schema.tables.map((table) =>
      table.id === target.id
        ? {
            ...table,
            fields: table.fields.filter((_, index) => index !== fieldIndex),
          }
        : table,
    ),
    refs: schema.refs.map((ref) => ({
      ...ref,
      source: shift(ref.source),
      target: shift(ref.target),
    })),
  }
}
