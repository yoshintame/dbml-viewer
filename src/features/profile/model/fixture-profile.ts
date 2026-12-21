import type {
  Metrics,
  OptimizerStats,
  OptimizerTuning,
} from '#src/features/layout/index'
import type { ProbeSnapshot } from '#src/shared/probe/index'

export interface ProfileOptions {
  seed: number
  iterationScale: number
  seedCount: number
  parallel: boolean
  autoClusters: boolean
  refinePasses: number
  tuning: OptimizerTuning
}

export interface FixtureProfile {
  fixture: string
  tables: number
  refs: number
  groups: number
  clusters: number
  options: ProfileOptions
  wallMs: { parse: number; optimize: number }
  probe: ProbeSnapshot
  stats: Omit<OptimizerStats, 'candidateScores'>
  score: number
  metrics: Metrics
  memory: { maxRssMb: number; rssMb: number; heapUsedMb: number }
}
