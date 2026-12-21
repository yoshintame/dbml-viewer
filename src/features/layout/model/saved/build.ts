import {
  getClusterBoxes,
  getGroupBoxes,
  getTableRects,
  type Positions,
} from '#src/features/layout/model/geometry/index'
import type { Cluster, Schema } from '#src/features/schema/index'
import { hashText } from '#src/shared/random/index'

import {
  compareText,
  getFieldsHash,
  getSchemaFingerprint,
  getSchemaRefs,
} from './fingerprint'
import { layoutVersions, type SavedLayout, type SavedTable } from './format'

interface ToSavedLayoutInput {
  schema: Schema
  positions: Positions
  seed: number
}

export function toSavedLayout({
  schema,
  positions,
  seed,
}: ToSavedLayoutInput): SavedLayout {
  const rectsByTable = getTableRects({ schema, positions })
  const tables = schema.tables.toSorted((a, b) => compareText(a.id, b.id))

  return {
    version: layoutVersions.format,
    schema: schema.name,
    fingerprint: getSchemaFingerprint(schema),
    engine: { layout: layoutVersions.engine, sizing: layoutVersions.sizing },
    seed,
    tables: new Map(
      tables.map((table): [string, SavedTable] => {
        const rect = rectsByTable.get(table.id)
        if (rect === undefined) throw new Error(`No rect for ${table.id}`)
        return [
          table.id,
          {
            ...rect,
            ...(table.groupId === undefined ? {} : { group: table.groupId }),
            fieldsHash: getFieldsHash(table),
          },
        ]
      }),
    ),
    groups: new Map(
      getGroupBoxes({ schema, rectsByTable })
        .toSorted((a, b) => compareText(a.group.id, b.group.id))
        .map(({ group, box }) => [group.id, box]),
    ),
    clusters: getClusterBoxes({ schema, rectsByTable })
      .toSorted((a, b) => compareText(a.cluster.id, b.cluster.id))
      .map(({ cluster, box }) => ({
        id: cluster.id,
        name: cluster.name,
        ...(cluster.groupId === undefined ? {} : { group: cluster.groupId }),
        tables: cluster.tableIds.toSorted(compareText),
        ...box,
      })),
    refs: getSchemaRefs(schema),
  }
}

export function withStableClusterIds(clusters: Cluster[]): Cluster[] {
  return clusters.map((cluster) => ({
    ...cluster,
    id: `auto-${hashText(
      JSON.stringify([
        cluster.groupId ?? null,
        cluster.tableIds.toSorted(compareText),
      ]),
    ).slice(0, 12)}`,
  }))
}

export function getSavedPositions(layout: SavedLayout): Positions {
  return new Map(
    [...layout.tables].map(([tableId, { x, y }]) => [tableId, { x, y }]),
  )
}

export function getSavedClusters(layout: SavedLayout): Cluster[] {
  return layout.clusters.map((cluster) => ({
    id: cluster.id,
    name: cluster.name,
    groupId: cluster.group,
    tableIds: cluster.tables,
  }))
}
