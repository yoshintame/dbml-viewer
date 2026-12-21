import { match } from 'ts-pattern'

import { type AbsolutePath } from '#src/features/layout/index'
import { addSchema, getWatchedPath } from '#src/features/review/model/registry'
import { checkSchemaPath } from '#src/features/review/model/schema-file'
import type { SchemaSources } from '#src/ports'

import type { ReviewDeps } from './deps'
import { changeEntries } from './registry'
import { type UpdateResult, updateSchema } from './update-schema'

interface RegisterSchemaInput {
  path: string
  layoutCache: boolean
  relayout: boolean
}

export type RegisterResult =
  | { kind: 'rejected'; reason: string }
  | Extract<UpdateResult, { kind: 'updated' }>

export async function registerSchema(
  deps: ReviewDeps,
  { path, layoutCache, relayout }: RegisterSchemaInput,
): Promise<RegisterResult> {
  const checked = await checkSchemaFile(deps, path)
  if (checked.kind === 'invalid')
    return { kind: 'rejected', reason: checked.reason }

  const entry = await changeEntries(deps, (entries) => {
    const added = addSchema({
      entries,
      path: checked.path,
      realPath: checked.realPath,
      layoutCache,
    })
    return { entries: added.entries, result: added.entry }
  })
  deps.watch.watch({ id: entry.id, path: getWatchedPath(entry) })
  const result = await updateSchema(deps, { id: entry.id, relayout })
  return match(result)
    .returnType<RegisterResult>()
    .with({ kind: 'updated' }, (updated) => updated)
    .with({ kind: 'unknown-schema' }, () => ({
      kind: 'rejected',
      reason: `${checked.path} was not registered`,
    }))
    .exhaustive()
}

type SchemaFileCheck =
  | { kind: 'valid'; path: AbsolutePath; realPath: string }
  | { kind: 'invalid'; reason: string }

async function checkSchemaFile(
  { sources }: { sources: SchemaSources },
  path: string,
): Promise<SchemaFileCheck> {
  const checked = checkSchemaPath(path)
  if (checked.kind === 'invalid') return checked
  return match(await sources.inspect(checked.path))
    .returnType<SchemaFileCheck>()
    .with({ kind: 'dbml-file' }, ({ realPath }) => ({
      kind: 'valid',
      path: checked.path,
      realPath,
    }))
    .with({ kind: 'missing' }, () => ({
      kind: 'invalid',
      reason: `${checked.path} does not exist`,
    }))
    .with({ kind: 'not-a-dbml-file' }, ({ reason }) => ({
      kind: 'invalid',
      reason,
    }))
    .exhaustive()
}
