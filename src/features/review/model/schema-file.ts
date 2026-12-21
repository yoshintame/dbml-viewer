import { isAbsolute } from 'node:path'

import { match, P } from 'ts-pattern'
import { z } from 'zod'

import {
  type AbsolutePath,
  resolveSchemaPath,
} from '#src/features/layout/index'

export type SchemaFile =
  | { kind: 'dbml-file'; realPath: string }
  | { kind: 'missing' }
  | { kind: 'not-a-dbml-file'; reason: string }

type SchemaPathCheck =
  | { kind: 'valid'; path: AbsolutePath }
  | { kind: 'invalid'; reason: string }

export function checkSchemaPath(path: string): SchemaPathCheck {
  return match(path)
    .returnType<SchemaPathCheck>()
    .with(
      P.when((value) => !isAbsolute(value)),
      () => ({
        kind: 'invalid',
        reason: `${path} is not an absolute path`,
      }),
    )
    .with(P.string.endsWith('.dbml'), (value) => ({
      kind: 'valid',
      path: resolveSchemaPath({ cwd: '/', path: value }),
    }))
    .otherwise(() => ({
      kind: 'invalid',
      reason: `${path} is not a .dbml file`,
    }))
}

const dbmlDiagnosticsSchema = z.object({
  diags: z.array(
    z.object({
      message: z.string(),
      location: z
        .object({
          start: z.object({ line: z.number(), column: z.number() }),
        })
        .optional(),
    }),
  ),
})

export function describeLayoutError(error: unknown) {
  const diagnostics = dbmlDiagnosticsSchema.safeParse(error)
  if (diagnostics.success)
    return diagnostics.data.diags
      .map(({ message, location }) =>
        location === undefined
          ? message
          : `${location.start.line}:${location.start.column} ${message}`,
      )
      .join('; ')
  return error instanceof Error ? error.message : String(error)
}
