import { applySchemaEdit, SchemaEdit } from '#src/features/bench/model/edits'
import type {
  StabilityReport,
  StabilityResult,
} from '#src/features/bench/model/model'
import {
  getDisplacement,
  type LayoutDeps,
  layoutSchema,
} from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

interface RunStabilityScenariosInput {
  schema: Schema
  seed: number
  iterationScale?: number
  refinePasses?: number | undefined
}

export async function runStabilityScenarios(
  deps: LayoutDeps,
  {
    schema,
    seed,
    iterationScale = 1,
    refinePasses,
  }: RunStabilityScenariosInput,
): Promise<StabilityReport> {
  const base = await layoutSchema(deps, {
    schema,
    seed,
    iterationScale,
    refinePasses,
  })
  const reseeded = await layoutSchema(deps, {
    schema,
    seed: seed + 1,
    iterationScale,
    refinePasses,
  })
  const scenarios: StabilityResult[] = []

  for (const edit of Object.values(SchemaEdit)) {
    const edited = applySchemaEdit({ schema, edit })
    const withPrevious = await layoutSchema(deps, {
      schema: edited,
      seed,
      previous: base.positions,
      iterationScale,
      refinePasses,
    })
    const fresh = await layoutSchema(deps, {
      schema: edited,
      seed,
      iterationScale,
      refinePasses,
    })
    scenarios.push({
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

  return {
    seedSpread: getDisplacement({
      previous: base.positions,
      next: reseeded.positions,
    }),
    scenarios,
  }
}
