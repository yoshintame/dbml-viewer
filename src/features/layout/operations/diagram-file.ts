import {
  getPositionsFromDiagramFile,
  toDiagramFile,
} from '#src/features/layout/model/diagram-file'
import type { Positions } from '#src/features/layout/model/geometry/index'
import type { RoutedEdge } from '#src/features/layout/model/routing/index'
import type { Schema } from '#src/features/schema/index'
import type { DiagramStore } from '#src/ports'

export async function readDiagramPositions(
  { store }: { store: DiagramStore },
  path: string,
): Promise<Positions> {
  return getPositionsFromDiagramFile(await store.readDiagram(path))
}

interface SaveDiagramInput {
  path: string
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export async function saveDiagram(
  { store }: { store: DiagramStore },
  { path, schema, positions, edges }: SaveDiagramInput,
) {
  await store.writeDiagram({
    path,
    diagram: toDiagramFile({ schema, positions, edges }),
  })
}
