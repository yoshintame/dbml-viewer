import { stat } from 'node:fs/promises'

import { match } from 'ts-pattern'

import type { SchemaFile } from '#src/features/review/index'
import type { SchemaSources } from '#src/ports'

import { getOptionalRealpath, readOptionalFile } from './optional-read'

export function createFsSchemaSources() {
  return {
    inspect: async (path) => {
      const real = await getOptionalRealpath(path)
      if (real === undefined) return { kind: 'missing' }
      const stats = await stat(real)
      return match({ isFile: stats.isFile(), isDbml: real.endsWith('.dbml') })
        .returnType<SchemaFile>()
        .with({ isFile: true, isDbml: true }, () => ({
          kind: 'dbml-file',
          realPath: real,
        }))
        .with({ isFile: false }, () => ({
          kind: 'not-a-dbml-file',
          reason: `${path} is not a regular file`,
        }))
        .otherwise(() => ({
          kind: 'not-a-dbml-file',
          reason: `${path} points to ${real}, which is not a .dbml file`,
        }))
    },
    read: async (path) => {
      const stats = await stat(path).catch(() => undefined)
      return stats?.isFile() === true ? readOptionalFile(path) : undefined
    },
  } satisfies SchemaSources
}
