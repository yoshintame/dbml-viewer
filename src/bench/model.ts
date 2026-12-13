import type { EvaluatedLayout } from '#src/metrics/index'
import type { Schema } from '#src/schema/index'
import type { StabilityResult } from '#src/stability/index'

import type { Fixture } from './fixtures'

export enum Variant {
  Hand = 'hand',
  ElkLayered = 'elk-layered',
  ElkStress = 'elk-stress',
  Hola = 'hola',
  Optimizer = 'optimizer',
}

export interface VariantResult extends EvaluatedLayout {
  variant: Variant
  note: string
}

export interface LabelledResult {
  label: string
  result: VariantResult
}

export interface SchemaResult {
  fixture: Fixture
  schema: Schema
  labelled: LabelledResult[]
  stability: StabilityResult[] | undefined
}
