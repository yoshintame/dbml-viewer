import type { Avoid } from 'libavoid-js'

import type { Positions } from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

import { auditRouterOptions, measureRouterSession } from './router-spike'
import { compareRouting } from './routing-comparison'
import {
  getRoutingScene,
  type RoutingScene,
  serializeRoutingScene,
} from './scene'

export interface RouterSpikes {
  getRoutingScene: (request: {
    schema: Schema
    positions: Positions
  }) => RoutingScene
  serializeRoutingScene: (scene: RoutingScene) => string
  compareRouting: (request: {
    name: string
    scene: RoutingScene
    scenePath: string
    repeat: number
  }) => Promise<string>
  auditRouterOptions: (request: {
    name: string
    schema: Schema
    positions: Positions
    repeat: number
  }) => string
  measureRouterSession: (request: {
    name: string
    schema: Schema
    positions: Positions
    trials: number
  }) => string
}

interface CreateRouterSpikesInput {
  avoid: Avoid
  nativeBinaryPath: string
}

export function createRouterSpikes({
  avoid,
  nativeBinaryPath,
}: CreateRouterSpikesInput) {
  return {
    getRoutingScene,
    serializeRoutingScene,
    compareRouting: (request) =>
      compareRouting({ ...request, avoid, nativeBinaryPath }),
    auditRouterOptions: (request) => auditRouterOptions({ ...request, avoid }),
    measureRouterSession: (request) =>
      measureRouterSession({ ...request, avoid }),
  } satisfies RouterSpikes
}
