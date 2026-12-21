import type { Displacement, EvaluatedLayout } from '#src/features/layout/index'
import type { Cluster, Schema } from '#src/features/schema/index'

import type { SchemaEdit } from './edits'

export enum FixtureVisibility {
  Public = 'public',
  Private = 'private',
}

export interface Fixture {
  name: string
  visibility: FixtureVisibility
  dbmlPath: string
  dbdiagramPath: string | undefined
}

export interface StabilityReport {
  seedSpread: Displacement
  scenarios: StabilityResult[]
}

export interface StabilityResult {
  edit: SchemaEdit
  withPrevious: Displacement
  fresh: Displacement
  scoreWithPrevious: number
  scoreFresh: number
}

export enum Variant {
  Hand = 'hand',
  ElkLayered = 'elk-layered',
  ElkStress = 'elk-stress',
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
