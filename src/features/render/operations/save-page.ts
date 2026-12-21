import type { Positions, RoutedEdge } from '#src/features/layout/index'
import { renderSchemaPage } from '#src/features/render/model/viewer-page'
import type { Schema } from '#src/features/schema/index'
import type { DiagramStore } from '#src/ports'

interface SavePageInput {
  path: string
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export async function savePage(
  { store }: { store: DiagramStore },
  { path, schema, positions, edges }: SavePageInput,
) {
  await store.writePage({
    path,
    html: renderSchemaPage({ title: schema.name, schema, positions, edges }),
  })
}
