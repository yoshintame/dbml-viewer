import {
  evaluatePositionsJob,
  evaluateStatesJob,
  runSeedJob,
} from '#src/features/layout/model/optimizer/index'
import type { RouteEdges } from '#src/features/layout/model/routing/index'
import type { EvaluationPool } from '#src/ports'

export function createInlinePool(routeEdges: RouteEdges) {
  return {
    runSeedJobs: (jobs) =>
      Promise.resolve(jobs.map((job) => runSeedJob({ job, routeEdges }))),
    evaluateStates: (job) =>
      Promise.resolve(evaluateStatesJob({ job, routeEdges })),
    evaluatePositions: (job) =>
      Promise.resolve(evaluatePositionsJob({ job, routeEdges })),
  } satisfies EvaluationPool
}
