import {
  getPositionsFromLayoutFile,
  toLayoutFile,
} from '#src/features/layout/model/file'
import type { Positions } from '#src/features/layout/model/geometry/index'
import type { RoutedEdge } from '#src/features/layout/model/routing/index'
import type { Schema } from '#src/features/schema/index'
import type { DiagramStore } from '#src/ports'

export async function readLayoutPositions(
  { store }: { store: DiagramStore },
  path: string,
): Promise<Positions> {
  return getPositionsFromLayoutFile(await store.readLayout(path))
}

interface SaveLayoutInput {
  path: string
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export async function saveLayout(
  { store }: { store: DiagramStore },
  { path, schema, positions, edges }: SaveLayoutInput,
) {
  await store.writeLayout({
    path,
    layout: toLayoutFile({ schema, positions, edges }),
  })
}
