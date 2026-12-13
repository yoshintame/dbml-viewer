import { type Column, emit, type RefDef, type TableDef } from './emit'

const userTypes: Record<string, string> = {
  accountnumber: 'nvarchar(15)',
  flag: 'bit',
  namestyle: 'bit',
  name: 'nvarchar(50)',
  ordernumber: 'nvarchar(25)',
  phone: 'nvarchar(25)',
}

const computedTypes: Record<string, string> = {
  'Customer.AccountNumber': 'varchar(10)',
  'Document.DocumentLevel': 'smallint',
  'Employee.OrganizationLevel': 'smallint',
  'PurchaseOrderDetail.LineTotal': 'money',
  'PurchaseOrderDetail.StockedQty': 'decimal(9,2)',
  'PurchaseOrderHeader.TotalDue': 'money',
  'SalesOrderDetail.LineTotal': 'numeric(38,6)',
  'SalesOrderHeader.SalesOrderNumber': 'nvarchar(25)',
  'SalesOrderHeader.TotalDue': 'money',
  'WorkOrder.StockedQty': 'int',
}

const groupNames: Record<string, string> = {
  Person: 'person',
  HumanResources: 'human_resources',
  Production: 'production',
  Purchasing: 'purchasing',
  Sales: 'sales',
}

const path = process.argv[2]
if (path === undefined)
  throw new Error('usage: adventure-works.ts <instawdb.sql>')
const sql = (await Bun.file(path).text())
  .replace(/^\uFEFF/, '')
  .replaceAll('\r', '')
  .replaceAll(/--[^\n]*/g, '')

const columnList = (text: string) =>
  [...text.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1] ?? '')

function parseType(table: string, column: string, rest: string) {
  if (rest.startsWith('AS ')) {
    const type = computedTypes[`${table}.${column}`]
    if (type === undefined)
      throw new Error(`no type for computed ${table}.${column}`)
    return type
  }
  const match = /^\[?(\w+)\]?\s*(?:\(([^)]*)\))?/.exec(rest)
  if (match === null) throw new Error(`bad column ${table}.${column}: ${rest}`)
  const base = (match[1] ?? '').toLowerCase()
  const args = match[2]
  if (base === 'xml') return 'xml'
  const user = userTypes[base]
  if (user !== undefined) return user
  return args === undefined ? base : `${base}(${args.replaceAll(/\s+/g, '')})`
}

interface Raw {
  schema: string
  table: TableDef
}

const raws: Raw[] = []
for (const m of sql.matchAll(
  /^CREATE TABLE \[(\w+)\]\.\[(\w+)\]\(\n([\s\S]*?)\n\) ON/gm,
)) {
  const schema = m[1] ?? ''
  const name = m[2] ?? ''
  const columns: Column[] = []
  for (const line of (m[3] ?? '').split('\n')) {
    const col = /^\s*\[([^\]]+)\]\s+(.*)$/.exec(line)
    if (col === null) continue
    const colName = col[1] ?? ''
    const rest = (col[2] ?? '').trim()
    columns.push({
      name: colName,
      type: parseType(name, colName, rest),
      pk: false,
      notNull: /\bNOT NULL\b/.test(rest),
      unique: /\bUNIQUE\b/.test(rest),
    })
  }
  raws.push({ schema, table: { name, columns } })
}

const key = (schema: string, table: string) => `${schema}.${table}`
const rawByKey = new Map(raws.map((r) => [key(r.schema, r.table.name), r]))
const findColumn = (schema: string, table: string, column: string) => {
  const found = rawByKey
    .get(key(schema, table))
    ?.table.columns.find((c) => c.name === column)
  if (found === undefined)
    throw new Error(`unknown column ${schema}.${table}.${column}`)
  return found
}

const pkCount = new Map<string, number>()
for (const m of sql.matchAll(
  /ALTER TABLE \[(\w+)\]\.\[(\w+)\] WITH CHECK ADD\s+CONSTRAINT \[\w+\] PRIMARY KEY (?:NON)?CLUSTERED\s*\(([^)]*)\)/g,
)) {
  const cols = columnList(m[3] ?? '')
  pkCount.set(key(m[1] ?? '', m[2] ?? ''), cols.length)
  for (const c of cols) findColumn(m[1] ?? '', m[2] ?? '', c).pk = true
}

for (const m of sql.matchAll(
  /CREATE UNIQUE (?:NONCLUSTERED |CLUSTERED )?INDEX \[\w+\] ON \[(\w+)\]\.\[(\w+)\]\s*\(([^)]*)\)/g,
)) {
  const cols = columnList(m[3] ?? '')
  if (cols.length === 1)
    findColumn(m[1] ?? '', m[2] ?? '', cols[0] ?? '').unique = true
}

const refs: RefDef[] = []
const composite: string[] = []
for (const m of sql.matchAll(
  /ALTER TABLE \[(\w+)\]\.\[(\w+)\] ADD\s([\s\S]*?);/g,
)) {
  const schema = m[1] ?? ''
  const table = m[2] ?? ''
  for (const fk of (m[3] ?? '').matchAll(
    /FOREIGN KEY\s*\(([^)]*)\)\s*REFERENCES \[(\w+)\]\.\[(\w+)\]\s*\(([^)]*)\)/g,
  )) {
    const childCols = columnList(fk[1] ?? '')
    const parentCols = columnList(fk[4] ?? '')
    const childColumn = childCols[0] ?? ''
    const parentColumn = parentCols[0] ?? ''
    if (childCols.length > 1)
      composite.push(
        `${table}(${childCols.join(', ')}) -> ${fk[3] ?? ''}(${parentCols.join(', ')})`,
      )
    findColumn(fk[2] ?? '', fk[3] ?? '', parentColumn)
    const child = findColumn(schema, table, childColumn)
    const soleKey = child.pk && pkCount.get(key(schema, table)) === 1
    refs.push({
      child: table,
      childColumn,
      parent: fk[3] ?? '',
      parentColumn,
      oneToOne: childCols.length === 1 && (soleKey || child.unique),
    })
  }
}

const schemaOrder = [...Object.keys(groupNames), 'dbo']
const sorted = raws.toSorted(
  (a, b) =>
    schemaOrder.indexOf(a.schema) - schemaOrder.indexOf(b.schema) ||
    a.table.name.localeCompare(b.table.name),
)
const order = new Map(sorted.map((r, i) => [r.table.name, i]))
const sortedRefs = refs
  .map((ref, i) => ({ ref, i }))
  .toSorted(
    (a, b) =>
      (order.get(a.ref.child) ?? 0) - (order.get(b.ref.child) ?? 0) ||
      a.i - b.i,
  )
  .map(({ ref }) => ref)

const groups = Object.entries(groupNames).map(([schema, name]) => ({
  name,
  tables: sorted.filter((r) => r.schema === schema).map((r) => r.table.name),
}))

console.error(
  `tables ${sorted.length}, refs ${refs.length}, one-to-one ${refs.filter((r) => r.oneToOne).length}`,
)
for (const line of composite) console.error(`composite ${line}`)

process.stdout.write(
  emit({
    header: [
      'AdventureWorks OLTP sample database (SQL Server), schema only.',
      'Source: https://github.com/microsoft/sql-server-samples (samples/databases/adventure-works/oltp-install-script/instawdb.sql)',
      'Copyright (c) Microsoft Corporation. MIT license (see README.md).',
      'Converted to DBML: schema prefixes removed (one TableGroup per original schema, dbo tables ungrouped);',
      'user-defined types resolved to base types; computed column types inferred; composite FKs reduced to',
      'their first column; indexes, defaults, checks, views and XML schema collections omitted.',
    ],
    tables: sorted.map((r) => r.table),
    refs: sortedRefs,
    groups,
  }),
)
