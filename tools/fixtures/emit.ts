export interface Column {
  name: string
  type: string
  pk: boolean
  notNull: boolean
  unique: boolean
}

export interface TableDef {
  name: string
  columns: Column[]
}

export interface RefDef {
  child: string
  childColumn: string
  parent: string
  parentColumn: string
  oneToOne: boolean
}

export interface GroupDef {
  name: string
  tables: string[]
}

interface EmitInput {
  header: string[]
  tables: TableDef[]
  refs: RefDef[]
  groups: GroupDef[]
}

const plainIdentifier = /^[A-Za-z_][A-Za-z0-9_]*$/

export function ident(name: string) {
  return plainIdentifier.test(name) ? name : `"${name}"`
}

function typeText(type: string) {
  return /[\s"'[\]]/.test(type) ? `"${type.replaceAll('"', '\\"')}"` : type
}

function settings(column: Column) {
  const parts = column.pk
    ? ['pk']
    : [
        ...(column.notNull ? ['not null'] : []),
        ...(column.unique ? ['unique'] : []),
      ]
  return parts.length === 0 ? '' : ` [${parts.join(', ')}]`
}

function emitTable(table: TableDef) {
  const width = Math.max(
    ...table.columns.map((column) => ident(column.name).length),
  )
  const lines = table.columns.map(
    (column) =>
      `  ${ident(column.name).padEnd(width)} ${typeText(column.type)}${settings(column)}`,
  )
  return [`Table ${ident(table.name)} {`, ...lines, '}'].join('\n')
}

function emitRef(ref: RefDef) {
  const op = ref.oneToOne ? '-' : '>'
  return `Ref: ${ident(ref.child)}.${ident(ref.childColumn)} ${op} ${ident(ref.parent)}.${ident(ref.parentColumn)}`
}

function emitGroup(group: GroupDef) {
  return [
    `TableGroup ${group.name} {`,
    ...group.tables.map((t) => `  ${ident(t)}`),
    '}',
  ].join('\n')
}

export function validate({ tables, refs, groups }: Omit<EmitInput, 'header'>) {
  const byName = new Map<string, TableDef>()
  for (const table of tables) {
    if (byName.has(table.name)) throw new Error(`duplicate table ${table.name}`)
    byName.set(table.name, table)
    const seen = new Set<string>()
    for (const column of table.columns) {
      if (seen.has(column.name))
        throw new Error(`duplicate column ${table.name}.${column.name}`)
      seen.add(column.name)
    }
  }
  const hasColumn = (table: string, column: string) =>
    byName.get(table)?.columns.some((c) => c.name === column) ?? false
  for (const ref of refs) {
    if (!hasColumn(ref.child, ref.childColumn))
      throw new Error(`missing child ${ref.child}.${ref.childColumn}`)
    if (!hasColumn(ref.parent, ref.parentColumn))
      throw new Error(`missing parent ${ref.parent}.${ref.parentColumn}`)
  }
  const grouped = new Set<string>()
  for (const group of groups)
    for (const table of group.tables) {
      if (!byName.has(table))
        throw new Error(`group ${group.name} has unknown ${table}`)
      if (grouped.has(table)) throw new Error(`table ${table} in two groups`)
      grouped.add(table)
    }
}

export function emit(input: EmitInput) {
  validate(input)
  const sections = [
    input.header.map((line) => `// ${line}`).join('\n'),
    ...input.tables.map(emitTable),
    input.refs.map(emitRef).join('\n'),
    ...input.groups.map(emitGroup),
  ]
  return `${sections.filter((s) => s.length > 0).join('\n\n')}\n`
}
