import type { Avoid } from 'libavoid-js'

import { auditRouterOptions, measureRouterSession } from './router-spike'
import { compareRouting } from './routing-comparison'
import { getRoutingScene, serializeRoutingScene } from './scene'

type WithoutAvoid<Run extends (input: never) => unknown> = Omit<
  Parameters<Run>[0],
  'avoid'
>

export function createRouterSpikes(avoid: Avoid) {
  return {
    getRoutingScene,
    serializeRoutingScene,
    compareRouting: (input: WithoutAvoid<typeof compareRouting>) =>
      compareRouting({ ...input, avoid }),
    auditRouterOptions: (input: WithoutAvoid<typeof auditRouterOptions>) =>
      auditRouterOptions({ ...input, avoid }),
    measureRouterSession: (input: WithoutAvoid<typeof measureRouterSession>) =>
      measureRouterSession({ ...input, avoid }),
  }
}

export type RouterSpikes = ReturnType<typeof createRouterSpikes>
