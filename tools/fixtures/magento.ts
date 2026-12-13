import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { type Column, emit, type RefDef, type TableDef } from './emit'

const [root, modulesArg, ...header] = process.argv.slice(2)
if (root === undefined || modulesArg === undefined)
  throw new Error(
    'usage: magento.ts <magento2 checkout> <Module,Module,...|all> [header line...]',
  )

type Attrs = Record<string, string>

interface Constraint {
  attrs: Attrs
  columns: string[]
}

interface Decl {
  module: string
  table: string
  attrs: Attrs
  columns: Attrs[]
  constraints: Constraint[]
}

const parseAttrs = (text: string): Attrs =>
  Object.fromEntries(
    [...text.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map(
      (m): [string, string] => [m[1] ?? '', m[2] ?? ''],
    ),
  )

function parseFile(module: string, xml: string): Decl[] {
  const decls: Decl[] = []
  let table: Decl | undefined
  let constraint: Constraint | undefined
  let inIndex = false
  const text = xml.replaceAll(/<!--[\s\S]*?-->/g, '')
  for (const m of text.matchAll(
    /<(\/?)([\w:]+)((?:\s+[\w:]+\s*=\s*"[^"]*")*)\s*(\/?)>/g,
  )) {
    const closing = m[1] === '/'
    const tag = m[2] ?? ''
    const attrs = parseAttrs(m[3] ?? '')
    const selfClosing = m[4] === '/'
    if (tag === 'table') {
      if (closing) {
        table = undefined
        continue
      }
      const decl: Decl = {
        module,
        table: attrs['name'] ?? '',
        attrs,
        columns: [],
        constraints: [],
      }
      decls.push(decl)
      table = selfClosing ? undefined : decl
    } else if (table === undefined) {
      continue
    } else if (tag === 'constraint') {
      if (closing) {
        constraint = undefined
        continue
      }
      const c: Constraint = { attrs, columns: [] }
      table.constraints.push(c)
      constraint = selfClosing ? undefined : c
    } else if (tag === 'index') {
      inIndex = !closing && !selfClosing
    } else if (tag === 'column' && !closing) {
      if (constraint !== undefined) constraint.columns.push(attrs['name'] ?? '')
      else if (!inIndex) table.columns.push(attrs)
    }
  }
  return decls
}

const moduleDir = join(root, 'app/code/Magento')
const allModules = readdirSync(moduleDir).toSorted()
const decls: Decl[] = []
for (const module of allModules) {
  const file = Bun.file(join(moduleDir, module, 'etc/db_schema.xml'))
  if (await file.exists()) decls.push(...parseFile(module, await file.text()))
}

const owners = new Map<string, string>()
for (const decl of decls) {
  if (decl.attrs['engine'] === undefined) continue
  const previous = owners.get(decl.table)
  if (previous !== undefined)
    throw new Error(`${decl.table} owned by ${previous} and ${decl.module}`)
  owners.set(decl.table, decl.module)
}
for (const decl of decls)
  if (!owners.has(decl.table))
    throw new Error(`${decl.table} has no owner (${decl.module})`)

const selected = new Set(
  modulesArg === 'all' ? new Set(owners.values()) : modulesArg.split(','),
)
for (const module of selected)
  if (![...owners.values()].includes(module))
    throw new Error(`module ${module} owns no tables`)

function columnType(attrs: Attrs) {
  const kind = attrs['xsi:type'] ?? ''
  const unsigned = attrs['unsigned'] === 'true' ? ' unsigned' : ''
  if (['int', 'smallint', 'bigint', 'tinyint'].includes(kind))
    return `${kind}${unsigned}`
  if (['decimal', 'float', 'double', 'real'].includes(kind)) {
    const precision = attrs['precision']
    const scale = attrs['scale']
    const args =
      precision === undefined
        ? ''
        : `(${precision}${scale === undefined ? '' : `,${scale}`})`
    return `${kind}${args}${unsigned}`
  }
  if (kind === 'varchar' || kind === 'varbinary')
    return `${kind}(${attrs['length'] ?? '255'})`
  return kind
}

const tableNames = [...owners.keys()].filter((t) =>
  selected.has(owners.get(t) ?? ''),
)
const tableOrder = (name: string) =>
  [...selected].indexOf(owners.get(name) ?? '')
tableNames.sort((a, b) => tableOrder(a) - tableOrder(b) || a.localeCompare(b))
const included = new Set(tableNames)

const tables: TableDef[] = []
const fks: Array<{ child: string; attrs: Attrs }> = []
const mismatched: string[] = []
const extensions: string[] = []
let droppedOutside = 0
const droppedByTarget = new Map<string, number>()

for (const name of tableNames) {
  const owner = owners.get(name) ?? ''
  for (const decl of decls)
    if (decl.table === name && decl.module !== owner)
      extensions.push(
        `${name} <- ${decl.module}${selected.has(decl.module) ? '' : ' (skipped)'}: ${decl.columns.length} columns, ${decl.constraints.length} constraints`,
      )
  const tableDecls = decls
    .filter((d) => d.table === name && selected.has(d.module))
    .toSorted((a, b) => Number(b.module === owner) - Number(a.module === owner))
  const columns = new Map<string, Column>()
  const constraints = new Map<string, Constraint>()
  for (const decl of tableDecls) {
    for (const attrs of decl.columns) {
      const colName = attrs['name'] ?? ''
      if (attrs['disabled'] === 'true') {
        columns.delete(colName)
        continue
      }
      columns.set(colName, {
        name: colName,
        type: columnType(attrs),
        pk: false,
        notNull: attrs['nullable'] === 'false',
        unique: false,
      })
    }
    for (const c of decl.constraints) {
      const id = c.attrs['referenceId'] ?? ''
      if (c.attrs['disabled'] === 'true') constraints.delete(id)
      else constraints.set(id, c)
    }
  }
  const primary = [...constraints.values()].find(
    (c) => c.attrs['xsi:type'] === 'primary',
  )
  for (const c of constraints.values()) {
    const kind = c.attrs['xsi:type']
    if (kind === 'primary')
      for (const col of c.columns) {
        const column = columns.get(col)
        if (column === undefined) throw new Error(`pk ${name}.${col} missing`)
        column.pk = true
      }
    if (kind === 'unique' && c.columns.length === 1) {
      const column = columns.get(c.columns[0] ?? '')
      if (column === undefined)
        throw new Error(`unique ${name}.${c.columns[0] ?? ''} missing`)
      column.unique = true
    }
    if (kind === 'foreign') {
      const target = c.attrs['referenceTable'] ?? ''
      if (c.attrs['table'] !== name)
        mismatched.push(`${name}: ${c.attrs['referenceId'] ?? ''}`)
      if (included.has(target)) fks.push({ child: name, attrs: c.attrs })
      else {
        droppedOutside++
        droppedByTarget.set(target, (droppedByTarget.get(target) ?? 0) + 1)
      }
    }
  }
  if (primary === undefined) console.error(`no pk: ${name}`)
  tables.push({ name, columns: [...columns.values()] })
}

const byName = new Map(tables.map((t) => [t.name, t]))
const pkSize = (table: string) =>
  byName.get(table)?.columns.filter((c) => c.pk).length ?? 0
const refs: RefDef[] = fks
  .map(({ child, attrs }) => {
    const childColumn = attrs['column'] ?? ''
    const column = byName
      .get(child)
      ?.columns.find((c) => c.name === childColumn)
    return {
      child,
      childColumn,
      parent: attrs['referenceTable'] ?? '',
      parentColumn: attrs['referenceColumn'] ?? '',
      oneToOne:
        column !== undefined &&
        ((column.pk && pkSize(child) === 1) || column.unique),
    }
  })
  .toSorted(
    (a, b) =>
      tableNames.indexOf(a.child) - tableNames.indexOf(b.child) ||
      a.childColumn.localeCompare(b.childColumn) ||
      a.parent.localeCompare(b.parent),
  )

const snake = (module: string) =>
  module.replaceAll(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
const groups = [...selected].map((module) => ({
  name: snake(module),
  tables: tableNames.filter((t) => owners.get(t) === module),
}))

const perModule = [...selected].map(
  (m) => `${m}:${tableNames.filter((t) => owners.get(t) === m).length}`,
)
console.error(perModule.join(' '))
console.error(
  `tables ${tables.length}, refs ${refs.length}, one-to-one ${refs.filter((r) => r.oneToOne).length}, dropped FKs to unselected modules ${droppedOutside}`,
)
console.error(
  [...droppedByTarget]
    .toSorted((a, b) => b[1] - a[1])
    .map(([t, n]) => `${t}(${owners.get(t) ?? '?'}):${n}`)
    .join(' '),
)
for (const line of mismatched) console.error(`table attribute mismatch ${line}`)
for (const line of extensions) console.error(`extension ${line}`)
process.stdout.write(emit({ header, tables, refs, groups }))
