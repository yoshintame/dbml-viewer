import type {
  EvaluatePositionsJob,
  EvaluateStatesJob,
  SeedJob,
} from '#src/features/layout/index'
import type { ProbeSnapshot } from '#src/shared/probe/index'

export type WorkerRequest =
  | { id: number; kind: 'seed'; job: SeedJob; profile: boolean }
  | { id: number; kind: 'evaluate'; job: EvaluateStatesJob; profile: boolean }
  | {
      id: number
      kind: 'evaluate-positions'
      job: EvaluatePositionsJob
      profile: boolean
    }

export interface WorkerResponse {
  id: number
  result?: unknown
  error?: string
  profile?: WorkerProfile
}

export interface WorkerProfile {
  loadMs: number
  computeMs: number
  measureMs: number
  resultBytes: number
  snapshot: ProbeSnapshot
}
