import type { Field, ForeignKeyTarget } from '#src/features/schema/index'

export enum DetailKind {
  Table = 'table',
  Field = 'field',
  Group = 'group',
}

interface GetFieldFlagsInput {
  field: Field
  foreignKeyTargets: ForeignKeyTarget[]
}

export function getFieldFlags({
  field,
  foreignKeyTargets,
}: GetFieldFlagsInput) {
  return [
    ...(field.isPrimaryKey ? ['PK'] : []),
    ...foreignKeyTargets.map((target) => getForeignKeyFlag(target)),
    ...(field.isNotNull ? ['not null'] : []),
    ...(field.isUnique ? ['unique'] : []),
    ...(field.defaultValue === undefined
      ? []
      : [`default ${field.defaultValue}`]),
    ...(field.isIncrement ? ['increment'] : []),
  ]
}

function getForeignKeyFlag({ table, fields }: ForeignKeyTarget) {
  const [field, ...rest] = fields
  return field !== undefined && rest.length === 0
    ? `FK → ${table}.${field}`
    : `FK → ${table}.(${fields.join(', ')})`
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
