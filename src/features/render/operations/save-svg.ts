import type { Positions, RoutedEdge } from '#src/features/layout/index'
import { renderSvg } from '#src/features/render/model/svg'
import type { Schema } from '#src/features/schema/index'
import type { DiagramStore } from '#src/ports'

interface SaveSvgInput {
  path: string
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export async function saveSvg(
  { store }: { store: DiagramStore },
  { path, schema, positions, edges }: SaveSvgInput,
) {
  await store.writeSvg({ path, svg: renderSvg({ schema, positions, edges }) })
}
