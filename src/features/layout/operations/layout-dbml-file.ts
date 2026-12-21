import {
  type Displacement,
  getDisplacement,
} from '#src/features/layout/model/optimizer/index'
import { parseDbml, type Schema } from '#src/features/schema/index'
import type { DiagramStore } from '#src/ports'

import { readLayoutPositions, saveLayout } from './layout-file'
import {
  type LayoutDeps,
  layoutSchema,
  type OptimizeResult,
} from './layout-schema'

export interface LayoutFileDeps extends LayoutDeps {
  store: DiagramStore
}

interface LayoutDbmlFileInput {
  schemaPath: string
  layoutPath: string
  previousLayoutPath: string | undefined
  seed: number
}

export interface LaidOutDbmlFile {
  schema: Schema
  result: OptimizeResult
  displacement: Displacement | undefined
}

export async function layoutDbmlFile(
  deps: LayoutFileDeps,
  { schemaPath, layoutPath, previousLayoutPath, seed }: LayoutDbmlFileInput,
): Promise<LaidOutDbmlFile> {
  const schema = parseDbml({
    name: getSchemaName(schemaPath),
    source: await deps.store.readSchemaSource(schemaPath),
  })
  const previous =
    previousLayoutPath === undefined
      ? undefined
      : await readLayoutPositions(deps, previousLayoutPath)
  const result = await layoutSchema(deps, { schema, seed, previous })
  const laidOut = { ...schema, clusters: result.clusters }
  await saveLayout(deps, {
    path: layoutPath,
    schema: laidOut,
    positions: result.positions,
    edges: result.edges,
  })

  return {
    schema: laidOut,
    result,
    displacement:
      previous === undefined
        ? undefined
        : getDisplacement({ previous, next: result.positions }),
  }
}

function getSchemaName(schemaPath: string) {
  return (
    schemaPath
      .split('/')
      .at(-1)
      ?.replace(/\.dbml$/, '') ?? 'schema'
  )
}
