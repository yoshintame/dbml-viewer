import {
  Cardinality,
  type Field,
  type Ref,
  type Schema,
} from '#src/features/schema/index'

export enum DetailKind {
  Table = 'table',
  Field = 'field',
  Group = 'group',
}

export function getForeignKeyTargetsByField(schema: Schema) {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const targetsByField = new Map<string, string[]>()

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
      `${toTable.name}.${toField.name}`,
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

function getForeignKeyDirection({ source, target }: Ref) {
  return source.cardinality === Cardinality.One &&
    target.cardinality === Cardinality.Many
    ? { from: target, to: source }
    : { from: source, to: target }
}

interface GetFieldFlagsInput {
  field: Field
  foreignKeyTargets: string[]
}

export function getFieldFlags({
  field,
  foreignKeyTargets,
}: GetFieldFlagsInput) {
  return [
    ...(field.isPrimaryKey ? ['PK'] : []),
    ...foreignKeyTargets.map((target) => `FK → ${target}`),
    ...(field.isNotNull ? ['not null'] : []),
    ...(field.isUnique ? ['unique'] : []),
    ...(field.defaultValue === undefined
      ? []
      : [`default ${field.defaultValue}`]),
    ...(field.isIncrement ? ['increment'] : []),
  ]
}

export interface ElementDetails {
  kind: DetailKind
  table?: string
  group?: string
  name: string
  type?: string
  flags: string[]
  note: string | undefined
}

export const dataAttributes = {
  kind: 'data-kind',
  table: 'data-table',
  group: 'data-group',
  name: 'data-name',
  type: 'data-type',
  flags: 'data-flags',
  note: 'data-note',
} as const satisfies Record<keyof ElementDetails, string>

export const flagAttributeSeparator = '\n'

const flagTitleSeparator = ' · '

export function getDetailAttributes({
  kind,
  table,
  group,
  name,
  type,
  flags,
  note,
}: ElementDetails) {
  return [
    { attribute: dataAttributes.kind, value: kind },
    { attribute: dataAttributes.table, value: table },
    { attribute: dataAttributes.group, value: group },
    { attribute: dataAttributes.name, value: name },
    { attribute: dataAttributes.type, value: type },
    {
      attribute: dataAttributes.flags,
      value:
        flags.length === 0 ? undefined : flags.join(flagAttributeSeparator),
    },
    { attribute: dataAttributes.note, value: note },
  ].flatMap(({ attribute, value }) =>
    value === undefined ? [] : [{ attribute, value }],
  )
}

export function getDetailsTitle({ name, type, flags, note }: ElementDetails) {
  return [
    type === undefined ? name : `${name}: ${type}`,
    ...(flags.length === 0 ? [] : [flags.join(flagTitleSeparator)]),
    ...(note === undefined ? [] : [note]),
  ].join('\n')
}
