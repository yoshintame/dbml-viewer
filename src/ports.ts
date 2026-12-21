import type {
  EvaluatePositionsJob,
  EvaluateStatesJob,
  FullCandidate,
  LayoutFile,
  Positions,
  PositionsScore,
  RoutedEdge,
  SeedJob,
  SeedResult,
} from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

export interface EdgeRouter {
  routeEdges: (request: {
    schema: Schema
    positions: Positions
    nudgedFallback: boolean
  }) => RoutedEdge[]
}

export interface StartLayouts {
  layered: (schema: Schema) => Promise<Positions>
  stress: (schema: Schema) => Promise<Positions>
}

export interface EvaluationPool {
  runSeedJobs: (jobs: SeedJob[]) => Promise<SeedResult[]>
  evaluateStates: (job: EvaluateStatesJob) => Promise<FullCandidate[]>
  evaluatePositions: (job: EvaluatePositionsJob) => Promise<PositionsScore[]>
}

export interface DiagramStore {
  readSchemaSource: (path: string) => Promise<string>
  readLayout: (path: string) => Promise<LayoutFile>
  writeLayout: (request: { path: string; layout: LayoutFile }) => Promise<void>
  writeSvg: (request: { path: string; svg: string }) => Promise<void>
}
