import { type Column, emit, type RefDef, type TableDef } from './emit'

const [path, ...header] = process.argv.slice(2)
if (path === undefined)
  throw new Error('usage: rails-schema.ts <schema.rb> [header line...]')
const lines = (await Bun.file(path).text()).split(/\r?\n/)

const str = (text: string, name: string) =>
  new RegExp(`\\b${name}: "([^"]+)"`).exec(text)?.[1]
const sym = (text: string, name: string) =>
  new RegExp(`\\b${name}: :(\\w+)`).exec(text)?.[1]
const num = (text: string, name: string) =>
  new RegExp(`\\b${name}: (\\d+)`).exec(text)?.[1]

function singularize(word: string) {
  if (word === 'people') return 'person'
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (/(ss|ch|sh|x|us|alias)es$/.test(word)) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

function columnType(kind: string, rest: string) {
  const limit = num(rest, 'limit')
  const precision = num(rest, 'precision')
  const scale = num(rest, 'scale')
  const args =
    precision !== undefined
      ? `(${precision}${scale === undefined ? '' : `,${scale}`})`
      : limit !== undefined
        ? `(${limit})`
        : ''
  return `${kind}${args}${/\barray: true\b/.test(rest) ? '[]' : ''}`
}

const tables: TableDef[] = []
const pkByTable = new Map<string, string>()
let current: TableDef | undefined
const uniqueSingles: Array<{ table: string; column: string }> = []

for (const line of lines) {
  const create = /^ {2}create_table "([^"]+)"(.*) do \|t\|$/.exec(line)
  if (create !== null) {
    const name = create[1] ?? ''
    const opts = create[2] ?? ''
    current = { name, columns: [] }
    tables.push(current)
    const idKind = sym(opts, 'id')
    if (!/\bid: false\b/.test(opts)) {
      const pkName = str(opts, 'primary_key') ?? 'id'
      current.columns.push({
        name: pkName,
        type: idKind ?? 'bigint',
        pk: true,
        notNull: true,
        unique: false,
      })
      pkByTable.set(name, pkName)
    }
    continue
  }
  if (current === undefined) continue
  if (/^ {2}end$/.test(line)) {
    current = undefined
    continue
  }
  const index = /^ {4}t\.index \[([^\]]*)\](.*)$/.exec(line)
  if (index !== null) {
    const cols = [...(index[1] ?? '').matchAll(/"([^"]+)"/g)].map(
      (m) => m[1] ?? '',
    )
    const rest = index[2] ?? ''
    if (
      cols.length === 1 &&
      /\bunique: true\b/.test(rest) &&
      !/\bwhere: /.test(rest)
    )
      uniqueSingles.push({ table: current.name, column: cols[0] ?? '' })
    continue
  }
  const col = /^ {4}t\.(\w+) "([^"]+)"(.*)$/.exec(line)
  if (col === null) continue
  const kind = col[1] ?? ''
  if (kind === 'index' || kind === 'check_constraint') continue
  const rest = col[3] ?? ''
  const column: Column = {
    name: col[2] ?? '',
    type: columnType(kind, rest),
    pk: false,
    notNull: /\bnull: false\b/.test(rest),
    unique: false,
  }
  current.columns.push(column)
}

const byName = new Map(tables.map((t) => [t.name, t]))
const getColumn = (table: string, column: string) => {
  const found = byName.get(table)?.columns.find((c) => c.name === column)
  if (found === undefined) throw new Error(`unknown column ${table}.${column}`)
  return found
}
for (const { table, column } of uniqueSingles)
  getColumn(table, column).unique = true

const refs: RefDef[] = []
for (const line of lines) {
  const fk = /^ {2}add_foreign_key "([^"]+)", "([^"]+)"(.*)$/.exec(line)
  if (fk === null) continue
  const child = fk[1] ?? ''
  const parent = fk[2] ?? ''
  const rest = fk[3] ?? ''
  const childColumn = str(rest, 'column') ?? `${singularize(parent)}_id`
  const parentColumn = str(rest, 'primary_key') ?? pkByTable.get(parent) ?? 'id'
  getColumn(parent, parentColumn)
  const column = getColumn(child, childColumn)
  refs.push({
    child,
    childColumn,
    parent,
    parentColumn,
    oneToOne: column.pk || column.unique,
  })
}

console.error(
  `tables ${tables.length}, refs ${refs.length}, one-to-one ${refs.filter((r) => r.oneToOne).length}`,
)
process.stdout.write(emit({ header, tables, refs, groups: [] }))
