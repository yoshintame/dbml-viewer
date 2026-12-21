import { rename } from 'node:fs/promises'
import { join } from 'node:path'

import {
  parseRegistry,
  type RegistryRead,
  serializeRegistry,
} from '#src/features/review/index'
import type { ReviewStore } from '#src/ports'

import { writeFileAtomically } from './atomic-write'
import { readOptionalDirectory, readOptionalFile } from './optional-read'

const safeIdPattern = /^[a-z0-9][a-z0-9-]*$/
const registryName = 'registry.json'
const backupPrefix = `${registryName}.broken-`

export function createFsReviewStore({ stateDir }: { stateDir: string }) {
  const registryPath = join(stateDir, registryName)

  function getDiagramPath(id: string) {
    return safeIdPattern.test(id)
      ? join(stateDir, 'diagrams', `${id}.svg`)
      : undefined
  }

  return {
    readRegistry: async () => {
      const source = await readOptionalFile(registryPath)
      return source === undefined
        ? ({ kind: 'missing' } satisfies RegistryRead)
        : parseRegistry(source)
    },
    writeRegistry: async (entries) => {
      await writeFileAtomically({
        path: registryPath,
        content: serializeRegistry(entries),
      })
    },
    backUpRegistry: async (suffix) => {
      const backupPath = join(stateDir, `${backupPrefix}${suffix}`)
      await rename(registryPath, backupPath)
      return backupPath
    },
    listRegistryBackups: async () =>
      ((await readOptionalDirectory(stateDir)) ?? [])
        .filter((name) => name.startsWith(backupPrefix))
        .toSorted()
        .map((name) => join(stateDir, name)),
    readDiagram: async (id) => {
      const path = getDiagramPath(id)
      return path === undefined ? undefined : readOptionalFile(path)
    },
    writeDiagram: async ({ id, svg }) => {
      const path = getDiagramPath(id)
      if (path === undefined) throw new Error(`Unsafe schema id ${id}`)
      await writeFileAtomically({ path, content: svg })
    },
  } satisfies ReviewStore
}
