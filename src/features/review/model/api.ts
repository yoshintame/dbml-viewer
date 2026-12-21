import { z } from 'zod'

import { parseJsonFile } from './json'
import { reviewOutcomeSchema } from './outcome'

export const serverName = 'dbml-viewer'

export const registerRequestSchema = z.object({
  path: z.string().min(1),
  layoutCache: z.boolean().default(false),
  relayout: z.boolean().default(false),
})

export type RegisterRequest = z.infer<typeof registerRequestSchema>

export const updateRequestSchema = z.object({
  relayout: z.boolean().default(false),
})

export const updateResponseSchema = z.object({
  id: z.string(),
  url: z.string(),
  layoutPath: z.string().optional(),
  outcome: reviewOutcomeSchema,
})

export type UpdateResponse = z.infer<typeof updateResponseSchema>

export const healthSchema = z.object({
  name: z.string(),
  version: z.string(),
  pid: z.number(),
  proof: z.string().optional(),
})

export type Health = z.infer<typeof healthSchema>

export const errorResponseSchema = z.object({ error: z.string() })

const serverSecretsSchema = z.object({
  token: z.string().min(32),
  secret: z.string().min(32),
})

export type ServerSecrets = z.infer<typeof serverSecretsSchema>

export type SecretsRead =
  | { kind: 'found'; secrets: ServerSecrets }
  | { kind: 'missing' }
  | { kind: 'invalid'; reason: string }

export function parseServerSecrets(source: string): SecretsRead {
  const parsed = parseJsonFile(source, serverSecretsSchema)
  return parsed.kind === 'valid'
    ? { kind: 'found', secrets: parsed.value }
    : parsed
}

export function serializeServerSecrets(secrets: ServerSecrets) {
  return `${JSON.stringify(secrets, null, 2)}\n`
}

export type ServerHealth =
  | { kind: 'down' }
  | { kind: 'unknown' }
  | { kind: 'up'; health: Health }

export type ServerReply<Value> =
  | { kind: 'ok'; value: Value }
  | { kind: 'rejected'; status: number; message: string }
