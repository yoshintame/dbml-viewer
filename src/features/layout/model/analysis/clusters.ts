import type { Cluster, Schema } from '#src/features/schema/index'

import {
  getNameTokens,
  getNeighboursByTable,
  getTableAffinities,
} from './affinity'

export const clusterConfig = {
  minTablesToSplit: 9,
  minClusterSize: 3,
  maxClusterSize: 8,
  leafOverflow: 2,
} as const

interface TableSet {
  groupId: string | undefined
  tableIds: string[]
}

export function inferClusters(schema: Schema): Cluster[] {
  const groupedIds = new Set(schema.groups.flatMap((group) => group.tableIds))
  const sets: TableSet[] = [
    ...schema.groups.map((group) => ({
      groupId: group.id,
      tableIds: group.tableIds,
    })),
    {
      groupId: undefined,
      tableIds: schema.tables
        .map((table) => table.id)
        .filter((tableId) => !groupedIds.has(tableId)),
    },
  ]

  return sets
    .filter(({ tableIds }) => tableIds.length >= clusterConfig.minTablesToSplit)
    .flatMap(({ groupId, tableIds }) => {
      const communities = splitIntoCommunities({ schema, tableIds }).filter(
        (members) => members.length > 1,
      )
      if (communities.length < 2) return []
      return communities.map((members, index) => ({
        id: `auto:${groupId ?? 'ungrouped'}:${index + 1}`,
        name: getClusterName({ schema, tableIds: members }),
        groupId,
        tableIds: members,
      }))
    })
}

interface SplitIntoCommunitiesInput {
  schema: Schema
  tableIds: string[]
}

function splitIntoCommunities({ schema, tableIds }: SplitIntoCommunitiesInput) {
  const order = new Map(tableIds.map((tableId, index) => [tableId, index]))
  const weights = getWeights({ schema, tableIds })
  const degreeById = new Map(
    tableIds.map((tableId) => [
      tableId,
      [...(weights.get(tableId)?.values() ?? [])].reduce(
        (sum, weight) => sum + weight,
        0,
      ),
    ]),
  )
  const totalWeight =
    [...degreeById.values()].reduce((sum, degree) => sum + degree, 0) / 2
  if (totalWeight === 0) return tableIds.map((tableId) => [tableId])

  let communities = tableIds.map((tableId) => [tableId])

  for (;;) {
    const merge = findBestMerge({
      communities,
      weights,
      degreeById,
      totalWeight,
    })
    if (merge === undefined) break
    communities = mergeCommunities({ communities, ...merge })
  }

  communities = mergeSmallCommunities({ communities, weights })

  return communities
    .map((members) =>
      members.toSorted((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
    )
    .toSorted(
      (a, b) => (order.get(a[0] ?? '') ?? 0) - (order.get(b[0] ?? '') ?? 0),
    )
}

interface GetWeightsInput {
  schema: Schema
  tableIds: string[]
}

function getWeights({ schema, tableIds }: GetWeightsInput) {
  const members = new Set(tableIds)
  const weights = new Map(
    tableIds.map((tableId) => [tableId, new Map<string, number>()] as const),
  )

  function add(a: string, b: string, weight: number) {
    if (a === b) return
    if (!(members.has(a) ? members.has(b) : false)) return
    const fromA = weights.get(a)
    const fromB = weights.get(b)
    fromA?.set(b, (fromA.get(b) ?? 0) + weight)
    fromB?.set(a, (fromB.get(a) ?? 0) + weight)
  }

  for (const ref of schema.refs) add(ref.source.tableId, ref.target.tableId, 1)
  for (const { a, b, weight } of getTableAffinities(schema)) add(a, b, weight)
  return weights
}

interface FindBestMergeInput {
  communities: string[][]
  weights: Map<string, Map<string, number>>
  degreeById: Map<string, number>
  totalWeight: number
}

function findBestMerge({
  communities,
  weights,
  degreeById,
  totalWeight,
}: FindBestMergeInput) {
  const degreeOf = (members: string[]) =>
    members.reduce((sum, tableId) => sum + (degreeById.get(tableId) ?? 0), 0)
  let best: { first: number; second: number; gain: number } | undefined

  communities.forEach((first, firstIndex) => {
    communities.forEach((second, secondIndex) => {
      if (secondIndex <= firstIndex) return
      if (first.length + second.length > clusterConfig.maxClusterSize) return
      const between = getWeightBetween({ first, second, weights })
      if (between === 0) return
      const gain =
        between / totalWeight -
        (degreeOf(first) * degreeOf(second)) / (2 * totalWeight * totalWeight)
      if (gain <= 1e-12) return
      if (best === undefined ? true : gain > best.gain + 1e-12)
        best = { first: firstIndex, second: secondIndex, gain }
    })
  })

  return best
}

interface MergeCommunitiesInput {
  communities: string[][]
  first: number
  second: number
}

function mergeCommunities({
  communities,
  first,
  second,
}: MergeCommunitiesInput) {
  return communities.flatMap((members, index) =>
    index === first
      ? [[...members, ...(communities[second] ?? [])]]
      : index === second
        ? []
        : [members],
  )
}

interface MergeSmallCommunitiesInput {
  communities: string[][]
  weights: Map<string, Map<string, number>>
}

function mergeSmallCommunities({
  communities,
  weights,
}: MergeSmallCommunitiesInput) {
  let result = communities

  for (;;) {
    const merge = result
      .map((members, index) => ({ members, index }))
      .filter(({ members }) => members.length < clusterConfig.minClusterSize)
      .flatMap(({ members, index }) => {
        const limit =
          clusterConfig.maxClusterSize +
          (members.length === 1 ? clusterConfig.leafOverflow : 0)
        const candidates = result.flatMap((other, otherIndex) => {
          if (otherIndex === index) return []
          if (members.length + other.length > limit) return []
          const between = getWeightBetween({
            first: members,
            second: other,
            weights,
          })
          return between > 0 ? [{ otherIndex, between }] : []
        })
        const [best] = candidates.toSorted((x, y) => y.between - x.between)
        return best === undefined
          ? []
          : [{ index, otherIndex: best.otherIndex }]
      })[0]
    if (merge === undefined) return result
    result = mergeCommunities({
      communities: result,
      first: Math.min(merge.index, merge.otherIndex),
      second: Math.max(merge.index, merge.otherIndex),
    })
  }
}

interface GetWeightBetweenInput {
  first: string[]
  second: string[]
  weights: Map<string, Map<string, number>>
}

function getWeightBetween({ first, second, weights }: GetWeightBetweenInput) {
  return first.reduce(
    (sum, tableId) =>
      sum +
      second.reduce(
        (inner, otherId) => inner + (weights.get(tableId)?.get(otherId) ?? 0),
        0,
      ),
    0,
  )
}

interface GetClusterNameInput {
  schema: Schema
  tableIds: string[]
}

function getClusterName({ schema, tableIds }: GetClusterNameInput) {
  const tokenLists = tableIds.map((tableId) => getNameTokens(tableId))
  const [first = []] = tokenLists
  const prefix: string[] = []
  for (const [index, token] of first.entries()) {
    if (!tokenLists.every((tokens) => tokens[index] === token)) break
    prefix.push(token)
  }
  if (prefix.length > 0) return prefix.join('_')

  const members = new Set(tableIds)
  const neighboursByTable = getNeighboursByTable(schema)
  const degreeById = new Map(
    tableIds.map((tableId) => [
      tableId,
      [...(neighboursByTable.get(tableId) ?? [])].filter((neighbour) =>
        members.has(neighbour),
      ).length,
    ]),
  )
  const [hub] = tableIds.toSorted(
    (a, b) => (degreeById.get(b) ?? 0) - (degreeById.get(a) ?? 0),
  )
  return hub ?? 'cluster'
}
