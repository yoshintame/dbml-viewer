import { describe, expect, test } from 'bun:test'

import {
  clusterConfig,
  inferClusters,
} from '#src/features/layout/model/analysis/index'
import { parseDbml, type Schema } from '#src/features/schema/index'

import { makeRef, makeSchema, makeTable } from './support'

async function loadFixture(name: string): Promise<Schema> {
  return parseDbml({
    name,
    source: await Bun.file(`fixtures/public/${name}.dbml`).text(),
  })
}

describe('auto-clusters', () => {
  test('the same schema gives the same clusters, and a fresh parse of it too', async () => {
    const first = await loadFixture('wide-world-importers')
    const second = await loadFixture('wide-world-importers')

    expect(inferClusters(first)).toEqual(inferClusters(first))
    expect(inferClusters(second)).toEqual(inferClusters(first))
  })

  test('chinook splits into the music catalog and the sales side, leafs and junctions follow their neighbours', async () => {
    const clusters = inferClusters(await loadFixture('chinook'))

    expect(
      clusters.map(({ name, groupId, tableIds }) => ({
        name,
        groupId,
        tableIds,
      })),
    ).toEqual([
      {
        name: 'Track',
        groupId: undefined,
        tableIds: [
          'Album',
          'Artist',
          'Genre',
          'MediaType',
          'Playlist',
          'PlaylistTrack',
          'Track',
        ],
      },
      {
        name: 'Customer',
        groupId: undefined,
        tableIds: ['Customer', 'Employee', 'Invoice', 'InvoiceLine'],
      },
    ])
  })

  test('clusters stay inside one TableGroup, only groups above the threshold are split, and small groups are left alone', async () => {
    const schema = await loadFixture('wide-world-importers')
    const clusters = inferClusters(schema)
    const groupsById = new Map(schema.groups.map((group) => [group.id, group]))

    expect(clusters.length).toBeGreaterThan(0)
    for (const cluster of clusters) {
      const group = groupsById.get(cluster.groupId ?? '')
      expect(group?.tableIds.length).toBeGreaterThanOrEqual(
        clusterConfig.minTablesToSplit,
      )
      expect(
        cluster.tableIds.every(
          (tableId) => group?.tableIds.includes(tableId) ?? false,
        ),
      ).toBe(true)
    }
    expect(inferClusters(await loadFixture('sakila'))).toEqual([])
  })

  test('a star of 9 tables, where the hub, its leaves and the overflow leaf would make one cluster of the whole set, gets no cluster', () => {
    const leafIds = Array.from({ length: 8 }, (_, index) => `leaf${index + 1}`)
    const schema = makeSchema({
      tables: [makeTable('hub'), ...leafIds.map((id) => makeTable(id))],
      refs: leafIds.map((id) =>
        makeRef({ id: `r_${id}`, from: id, to: 'hub' }),
      ),
    })

    expect(inferClusters(schema)).toEqual([])
  })

  test('a set that splits into one cluster plus loose tables gets no cluster', () => {
    const leafIds = Array.from({ length: 6 }, (_, index) => `leaf${index + 1}`)
    const schema = makeSchema({
      tables: [
        makeTable('hub'),
        ...leafIds.map((id) => makeTable(id)),
        makeTable('loose1'),
        makeTable('loose2'),
      ],
      refs: leafIds.map((id) =>
        makeRef({ id: `r_${id}`, from: id, to: 'hub' }),
      ),
    })

    expect(inferClusters(schema)).toEqual([])
  })
})
