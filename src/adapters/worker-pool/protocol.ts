import type {
  EvaluatePositionsJob,
  EvaluateStatesJob,
  SeedJob,
} from '#src/features/layout/index'
import type { ProbeSnapshot } from '#src/shared/probe/index'

interface RequestBase {
  id: number
  profile: boolean
  skippedPasses: string[]
}

export type WorkerRequest = RequestBase &
  (
    | { kind: 'seed'; job: SeedJob }
    | { kind: 'evaluate'; job: EvaluateStatesJob }
    | { kind: 'evaluate-positions'; job: EvaluatePositionsJob }
  )

export interface WorkerResponse {
  id: number
  result?: unknown
  error?: string
  profile?: WorkerProfile | undefined
  crashedPasses?: string[]
}

export interface WorkerProfile {
  loadMs: number
  computeMs: number
  measureMs: number
  resultBytes: number
  snapshot: ProbeSnapshot
}
