import type { EvaluatedLayout } from '#src/metrics/index'
import type { Cluster, Schema } from '#src/schema/index'
import type { StabilityReport } from '#src/stability/index'

import type { Fixture } from './fixtures'

export enum Variant {
  Hand = 'hand',
  ElkLayered = 'elk-layered',
  ElkStress = 'elk-stress',
  Hola = 'hola',
  Optimizer = 'optimizer',
  OptimizerFlat = 'optimizer-flat',
}

export interface VariantResult extends EvaluatedLayout {
  variant: Variant
  clusters: Cluster[]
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
  stability: StabilityReport | undefined
}
