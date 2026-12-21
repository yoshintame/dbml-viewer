import { match } from 'ts-pattern'
import { z } from 'zod'

import {
  type Health,
  type SecretsRead,
  type ServerHealth,
  serverName,
  type ServerSecrets,
} from './api'
import { getHealthProof, isSameSecret } from './auth'

const defaultReviewPort = 4527

const portSchema = z.coerce.number().int().min(1).max(65_535)

export function parsePort(value: string | undefined) {
  const parsed = portSchema.safeParse(value ?? defaultReviewPort)
  return parsed.success ? parsed.data : undefined
}

export const serverTimings = {
  pollMs: 100,
  startTimeoutMs: 20_000,
  stopTimeoutMs: 10_000,
}

export enum UnverifiedReason {
  NoSecrets = 'no-secrets',
  InvalidSecrets = 'invalid-secrets',
  WrongProof = 'wrong-proof',
}

export type ServerState =
  | { kind: 'down' }
  | { kind: 'foreign' }
  | { kind: 'unverified'; health: Health; reason: UnverifiedReason }
  | { kind: 'ours'; health: Health; secrets: ServerSecrets }
  | { kind: 'outdated'; health: Health; secrets: ServerSecrets }

interface GetServerStateInput {
  health: ServerHealth
  secrets: SecretsRead
  nonce: string
  version: string
}

export function getServerState({
  health,
  secrets,
  nonce,
  version,
}: GetServerStateInput): ServerState {
  if (health.kind !== 'up' || health.health.name !== serverName)
    return health.kind === 'down' ? { kind: 'down' } : { kind: 'foreign' }

  const running = health.health
  return match(secrets)
    .returnType<ServerState>()
    .with({ kind: 'missing' }, () => ({
      kind: 'unverified',
      health: running,
      reason: UnverifiedReason.NoSecrets,
    }))
    .with({ kind: 'invalid' }, () => ({
      kind: 'unverified',
      health: running,
      reason: UnverifiedReason.InvalidSecrets,
    }))
    .with({ kind: 'found' }, ({ secrets: known }) =>
      match({
        isProven: isSameSecret({
          given: running.proof,
          expected: getHealthProof({ secret: known.secret, nonce }),
        }),
        isCurrent: running.version === version,
      })
        .returnType<ServerState>()
        .with({ isProven: false }, () => ({
          kind: 'unverified',
          health: running,
          reason: UnverifiedReason.WrongProof,
        }))
        .with({ isCurrent: true }, () => ({
          kind: 'ours',
          health: running,
          secrets: known,
        }))
        .with({ isCurrent: false }, () => ({
          kind: 'outdated',
          health: running,
          secrets: known,
        }))
        .exhaustive(),
    )
    .exhaustive()
}
