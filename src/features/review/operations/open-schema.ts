import { match } from 'ts-pattern'

import type { AbsolutePath } from '#src/features/layout/index'
import type { UpdateResponse } from '#src/features/review/model/api'

import {
  type EnsuredServer,
  ensureServer,
  type ServerControlDeps,
} from './server-control'

interface OpenSchemaInput {
  path: AbsolutePath
  layoutCache: boolean
  relayout: boolean
}

export type OpenResult =
  | Exclude<EnsuredServer, { kind: 'ready' }>
  | ({ kind: 'opened'; started: boolean } & UpdateResponse)
  | { kind: 'rejected'; status: number; message: string }

export async function openSchema(
  deps: ServerControlDeps,
  { path, layoutCache, relayout }: OpenSchemaInput,
): Promise<OpenResult> {
  const server = await ensureServer(deps)
  if (server.kind !== 'ready') return server

  const reply = await deps.server.register({
    token: server.secrets.token,
    schema: { path, layoutCache, relayout },
  })
  return match(reply)
    .returnType<OpenResult>()
    .with({ kind: 'ok' }, ({ value }) => ({
      kind: 'opened',
      started: server.started,
      ...value,
    }))
    .with({ kind: 'rejected' }, ({ status, message }) => ({
      kind: 'rejected',
      status,
      message,
    }))
    .exhaustive()
}
