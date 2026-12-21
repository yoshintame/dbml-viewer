import { match } from 'ts-pattern'

import type { ServerSecrets } from '#src/features/review/model/api'
import {
  getServerState,
  type ServerState,
  serverTimings,
} from '#src/features/review/model/server-state'
import type {
  ReviewServer,
  ServerProcess,
  ServerSecretsStore,
} from '#src/ports'

export interface ServerControlDeps {
  server: ReviewServer
  process: ServerProcess
  secrets: ServerSecretsStore
  sleep: (ms: number) => Promise<void>
  createNonce: () => string
  version: string
}

export async function readServerState(
  deps: ServerControlDeps,
): Promise<ServerState> {
  const nonce = deps.createNonce()
  return getServerState({
    health: await deps.server.health(nonce),
    secrets: await deps.secrets.read(),
    nonce,
    version: deps.version,
  })
}

type Unverified = Extract<ServerState, { kind: 'unverified' }>

export type EnsuredServer =
  | { kind: 'ready'; secrets: ServerSecrets; started: boolean }
  | { kind: 'port-taken' }
  | Unverified
  | { kind: 'start-timeout' }
  | { kind: 'stop-timeout' }

export async function ensureServer(
  deps: ServerControlDeps,
): Promise<EnsuredServer> {
  return match(await readServerState(deps))
    .returnType<Promise<EnsuredServer> | EnsuredServer>()
    .with({ kind: 'ours' }, ({ secrets }) => ({
      kind: 'ready',
      secrets,
      started: false,
    }))
    .with({ kind: 'foreign' }, () => ({ kind: 'port-taken' }))
    .with({ kind: 'unverified' }, (unverified) => unverified)
    .with({ kind: 'outdated' }, async ({ secrets }) => {
      const stopped = await shutdownServer(deps, secrets)
      return stopped ? startServer(deps) : { kind: 'stop-timeout' }
    })
    .with({ kind: 'down' }, () => startServer(deps))
    .exhaustive()
}

export type StopResult =
  | { kind: 'stopped' }
  | { kind: 'not-running' }
  | { kind: 'foreign' }
  | Unverified
  | { kind: 'stop-timeout' }

export async function stopServer(deps: ServerControlDeps): Promise<StopResult> {
  return match(await readServerState(deps))
    .returnType<Promise<StopResult> | StopResult>()
    .with({ kind: 'down' }, () => ({ kind: 'not-running' }))
    .with({ kind: 'foreign' }, () => ({ kind: 'foreign' }))
    .with({ kind: 'unverified' }, (unverified) => unverified)
    .with({ kind: 'ours' }, { kind: 'outdated' }, async ({ secrets }) =>
      (await shutdownServer(deps, secrets))
        ? { kind: 'stopped' }
        : { kind: 'stop-timeout' },
    )
    .exhaustive()
}

async function startServer(deps: ServerControlDeps): Promise<EnsuredServer> {
  deps.process.start()
  const state = await waitForState(deps, {
    timeoutMs: serverTimings.startTimeoutMs,
    isDone: (current) => current.kind === 'ours',
  })
  return state.kind === 'ours'
    ? { kind: 'ready', secrets: state.secrets, started: true }
    : { kind: 'start-timeout' }
}

async function shutdownServer(
  deps: ServerControlDeps,
  { token }: ServerSecrets,
) {
  await deps.server.shutdown(token)
  const state = await waitForState(deps, {
    timeoutMs: serverTimings.stopTimeoutMs,
    isDone: (current) => current.kind === 'down',
  })
  return state.kind === 'down'
}

interface WaitForStateInput {
  timeoutMs: number
  isDone: (state: ServerState) => boolean
}

async function waitForState(
  deps: ServerControlDeps,
  { timeoutMs, isDone }: WaitForStateInput,
) {
  let state = await readServerState(deps)
  for (
    let waitedMs = 0;
    waitedMs < timeoutMs && !isDone(state);
    waitedMs += serverTimings.pollMs
  ) {
    await deps.sleep(serverTimings.pollMs)
    state = await readServerState(deps)
  }
  return state
}
