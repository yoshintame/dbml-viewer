import { z } from 'zod'

type JsonParse<Value> =
  | { kind: 'valid'; value: Value }
  | { kind: 'invalid'; reason: string }

export function parseJsonFile<Schema extends z.ZodType>(
  source: string,
  schema: Schema,
): JsonParse<z.infer<Schema>> {
  let json: unknown
  try {
    json = JSON.parse(source)
  } catch (error) {
    return { kind: 'invalid', reason: String(error) }
  }
  const parsed = schema.safeParse(json)
  return parsed.success
    ? { kind: 'valid', value: parsed.data }
    : { kind: 'invalid', reason: z.prettifyError(parsed.error) }
}
