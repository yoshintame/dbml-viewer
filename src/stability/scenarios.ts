import type { Avoid } from 'libavoid-js'

import {
  type Displacement,
  getDisplacement,
  optimizeLayout,
} from '#src/optimizer/index'
import type { Schema } from '#src/schema/index'

import { applySchemaEdit, SchemaEdit } from './edits'

export interface StabilityResult {
  edit: SchemaEdit
  withPrevious: Displacement
  fresh: Displacement
  scoreWithPrevious: number
  scoreFresh: number
}

interface RunStabilityScenariosInput {
  schema: Schema
  avoid: Avoid
  seed: number
  iterationScale?: number
}

export async function runStabilityScenarios({
  schema,
  avoid,
  seed,
  iterationScale = 1,
}: RunStabilityScenariosInput): Promise<StabilityResult[]> {
  const base = await optimizeLayout({ schema, avoid, seed, iterationScale })
  const results: StabilityResult[] = []

  for (const edit of Object.values(SchemaEdit)) {
    const edited = applySchemaEdit(schema, edit)
    const withPrevious = await optimizeLayout({
      schema: edited,
      avoid,
      seed,
      previous: base.positions,
      iterationScale,
    })
    const fresh = await optimizeLayout({
      schema: edited,
      avoid,
      seed: seed + 1,
      iterationScale,
    })
    results.push({
      edit,
      withPrevious: getDisplacement({
        previous: base.positions,
        next: withPrevious.positions,
      }),
      fresh: getDisplacement({
        previous: base.positions,
        next: fresh.positions,
      }),
      scoreWithPrevious: withPrevious.score.total,
      scoreFresh: fresh.score.total,
    })
  }

  return results
}
