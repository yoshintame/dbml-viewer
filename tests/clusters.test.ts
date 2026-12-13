import { describe, expect, test } from 'bun:test'

import { clusterConfig, inferClusters } from '#src/analysis/index'
import { parseDbml, type Schema } from '#src/schema/index'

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
})
