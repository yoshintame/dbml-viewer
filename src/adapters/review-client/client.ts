import { match } from 'ts-pattern'
import type { z } from 'zod'

import {
  errorResponseSchema,
  healthPath,
  healthSchema,
  nonceParameter,
  schemasPath,
  type ServerHealth,
  type ServerReply,
  shutdownPath,
  updateResponseSchema,
} from '#src/features/review/index'
import type { ReviewServer } from '#src/ports'

const healthTimeoutMs = 2000

export function createReviewServerClient({ port }: { port: number }) {
  const baseUrl = `http://127.0.0.1:${port}`

  return {
    health: async (nonce) => {
      const url = new URL(healthPath, baseUrl)
      url.searchParams.set(nonceParameter, nonce)
      const response = await fetch(url, {
        signal: AbortSignal.timeout(healthTimeoutMs),
      }).catch(() => undefined)
      if (response === undefined) return { kind: 'down' }
      const parsed = healthSchema.safeParse(
        await response.json().catch(() => undefined),
      )
      return parsed.success
        ? ({ kind: 'up', health: parsed.data } satisfies ServerHealth)
        : { kind: 'unknown' }
    },
    register: async ({ token, schema }) =>
      readReply(
        await fetch(new URL(schemasPath, baseUrl), {
          method: 'POST',
          headers: getHeaders(token),
          body: JSON.stringify(schema),
          timeout: false,
        }),
        updateResponseSchema,
      ),
    shutdown: async (token) => {
      const response = await fetch(new URL(shutdownPath, baseUrl), {
        method: 'POST',
        headers: getHeaders(token),
      }).catch(() => undefined)
      return response === undefined
        ? { kind: 'ok', value: undefined }
        : readReply(response, undefined)
    },
  } satisfies ReviewServer
}

function getHeaders(token: string) {
  return {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  }
}

async function readReply<Schema extends z.ZodType>(
  response: Response,
  schema: Schema,
): Promise<ServerReply<z.infer<Schema>>>
async function readReply(
  response: Response,
  schema: undefined,
): Promise<ServerReply<undefined>>
async function readReply(
  response: Response,
  schema: z.ZodType | undefined,
): Promise<ServerReply<unknown>> {
  const body: unknown = await response.json().catch(() => undefined)
  return match(response.ok)
    .returnType<ServerReply<unknown>>()
    .with(true, () => ({ kind: 'ok', value: schema?.parse(body) }))
    .with(false, () => ({
      kind: 'rejected',
      status: response.status,
      message:
        errorResponseSchema.safeParse(body).data?.error ?? response.statusText,
    }))
    .exhaustive()
}
