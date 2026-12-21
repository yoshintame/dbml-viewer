import type { Schema, Table } from '#src/features/schema/index'
import { measure } from '#src/shared/probe/index'

export enum AffinityReason {
  Leaf = 'leaf',
  Junction = 'junction',
  NamePrefix = 'name-prefix',
  SharedPrefix = 'shared-prefix',
}

export interface TableAffinity {
  a: string
  b: string
  weight: number
  reasons: AffinityReason[]
}

const affinityWeights = {
  [AffinityReason.Leaf]: 2,
  [AffinityReason.Junction]: 1.5,
  [AffinityReason.NamePrefix]: 1.5,
  [AffinityReason.SharedPrefix]: 0.5,
} as const satisfies Record<AffinityReason, number>

const affinitiesBySchema = new WeakMap<Schema, TableAffinity[]>()

export function getTableAffinities(schema: Schema): TableAffinity[] {
  const cached = affinitiesBySchema.get(schema)
  if (cached !== undefined) return cached
  const affinities = measure('analysis.affinities', () =>
    deriveTableAffinities(schema),
  )
  affinitiesBySchema.set(schema, affinities)
  return affinities
}

function deriveTableAffinities(schema: Schema): TableAffinity[] {
  const neighboursByTable = getNeighboursByTable(schema)
  const affinitiesByPair = new Map<string, TableAffinity>()

  function add(first: string, second: string, reason: AffinityReason) {
    const [a, b] = first < second ? [first, second] : [second, first]
    const key = `${a}\n${b}`
    const existing = affinitiesByPair.get(key) ?? {
      a,
      b,
      weight: 0,
      reasons: [],
    }
    if (existing.reasons.includes(reason)) return
    affinitiesByPair.set(key, {
      a,
      b,
      weight: existing.weight + affinityWeights[reason],
      reasons: [...existing.reasons, reason],
    })
  }

  for (const table of schema.tables) {
    const neighbours = neighboursByTable.get(table.id) ?? new Set<string>()
    const only = neighbours.size === 1 ? [...neighbours][0] : undefined
    if (only !== undefined) add(table.id, only, AffinityReason.Leaf)
    for (const parent of getJunctionParents({ schema, table }))
      add(table.id, parent, AffinityReason.Junction)
  }

  const tokensByTable = new Map(
    schema.tables.map((table) => [table.id, getNameTokens(table.id)] as const),
  )
  schema.tables.forEach((table, index) => {
    const tokens = tokensByTable.get(table.id) ?? []
    for (const other of schema.tables.slice(index + 1)) {
      const otherTokens = tokensByTable.get(other.id) ?? []
      const isConnected =
        neighboursByTable.get(table.id)?.has(other.id) ?? false
      const reason = isTokenPrefix(tokens, otherTokens)
        ? AffinityReason.NamePrefix
        : isConnected
          ? sharesLeadingName(table.id, other.id)
            ? AffinityReason.SharedPrefix
            : undefined
          : undefined
      if (reason !== undefined) add(table.id, other.id, reason)
    }
  })

  return [...affinitiesByPair.values()].toSorted((first, second) =>
    first.a === second.a
      ? first.b.localeCompare(second.b)
      : first.a.localeCompare(second.a),
  )
}

export function getNeighboursByTable(schema: Schema) {
  const neighboursByTable = new Map(
    schema.tables.map((table) => [table.id, new Set<string>()] as const),
  )
  for (const ref of schema.refs) {
    if (ref.source.tableId === ref.target.tableId) continue
    neighboursByTable.get(ref.source.tableId)?.add(ref.target.tableId)
    neighboursByTable.get(ref.target.tableId)?.add(ref.source.tableId)
  }
  return neighboursByTable
}

interface GetJunctionParentsInput {
  schema: Schema
  table: Table
}

function getJunctionParents({ schema, table }: GetJunctionParentsInput) {
  const outgoing = schema.refs.filter((ref) =>
    ref.source.tableId === table.id ? ref.target.tableId !== table.id : false,
  )
  const parents = [...new Set(outgoing.map((ref) => ref.target.tableId))]
  const foreignKeyFields = new Set(
    outgoing.flatMap((ref) => ref.source.fieldIndexes),
  )
  const isMostlyForeignKeys =
    foreignKeyFields.size * 2 >= Math.max(1, table.fields.length)
  return parents.length >= 2 ? (isMostlyForeignKeys ? parents : []) : []
}

export function getNameTokens(tableId: string) {
  const tableName = tableId.split('.').at(-1) ?? tableId
  return tableName
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0)
}

function isTokenPrefix(first: string[], second: string[]) {
  const [shorter, longer] =
    first.length <= second.length ? [first, second] : [second, first]
  if (shorter.length === 0 || shorter.length === longer.length) return false
  return shorter.every((token, index) => longer[index] === token)
}

function sharesLeadingName(first: string, second: string) {
  const firstSchema = first.includes('.') ? first.split('.')[0] : undefined
  const secondSchema = second.includes('.') ? second.split('.')[0] : undefined
  if (firstSchema !== undefined ? firstSchema === secondSchema : false)
    return true
  const [firstToken] = getNameTokens(first)
  const [secondToken] = getNameTokens(second)
  return firstToken === undefined ? false : firstToken === secondToken
}
