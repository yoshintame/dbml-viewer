import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import {
  parseServerSecrets,
  type SecretsRead,
  serializeServerSecrets,
  type ServerSecrets,
} from '#src/features/review/index'
import type { ServerSecretsStore } from '#src/ports'

import { writeFileAtomically } from './atomic-write'
import { readOptionalFile } from './optional-read'

const secretsMode = 0o600
const stateDirMode = 0o700

interface CreateFsServerSecretsInput {
  stateDir: string
  port: number
}

export function createFsServerSecrets({
  stateDir,
  port,
}: CreateFsServerSecretsInput) {
  const path = join(stateDir, `server-${port}.json`)

  return {
    read: async () => {
      const source = await readOptionalFile(path)
      return source === undefined
        ? ({ kind: 'missing' } satisfies SecretsRead)
        : parseServerSecrets(source)
    },
    write: async (secrets: ServerSecrets) => {
      await mkdir(stateDir, { recursive: true, mode: stateDirMode })
      await writeFileAtomically({
        path,
        content: serializeServerSecrets(secrets),
        mode: secretsMode,
      })
    },
    remove: async () => {
      await rm(path, { force: true })
    },
  } satisfies ServerSecretsStore & {
    write: (secrets: ServerSecrets) => Promise<void>
    remove: () => Promise<void>
  }
}
