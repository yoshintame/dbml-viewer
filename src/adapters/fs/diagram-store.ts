import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { match } from 'ts-pattern'

import {
  parseDiagramFile,
  parseSavedLayout,
  serializeSavedLayout,
} from '#src/features/layout/index'
import type { DiagramStore } from '#src/ports'

export function createFsDiagramStore() {
  return {
    readSchemaSource: (path) => Bun.file(path).text(),
    readDiagram: async (path) => parseDiagramFile(await Bun.file(path).text()),
    writeDiagram: async ({ path, diagram }) => {
      await Bun.write(path, `${JSON.stringify(diagram, null, 2)}\n`)
    },
    readSavedLayout: async (path) => {
      const entry = await inspectLayoutPath(path)
      return match(entry)
        .with({ kind: 'missing' }, { kind: 'unsafe' }, (result) => result)
        .with({ kind: 'file' }, async () =>
          parseSavedLayout(await Bun.file(path).text()),
        )
        .exhaustive()
    },
    writeSavedLayout: async ({ path, layout }) => {
      const entry = await inspectLayoutPath(path)
      return match(entry)
        .with({ kind: 'unsafe' }, (result) => result)
        .with({ kind: 'missing' }, { kind: 'file' }, async () => {
          await writeFileAtomically({
            path,
            content: serializeSavedLayout(layout),
          })
          return { kind: 'written' as const }
        })
        .exhaustive()
    },
    writeSvg: async ({ path, svg }) => {
      await Bun.write(path, svg)
    },
    writePage: async ({ path, html }) => {
      await Bun.write(path, html)
    },
  } satisfies DiagramStore
}

type LayoutPathEntry =
  | { kind: 'missing' }
  | { kind: 'file' }
  | { kind: 'unsafe'; reason: string }

async function inspectLayoutPath(path: string): Promise<LayoutPathEntry> {
  const stats = await lstat(path).catch((error: unknown) =>
    match(error)
      .with({ code: 'ENOENT' }, () => undefined)
      .otherwise(() => {
        throw error
      }),
  )
  if (stats === undefined) return { kind: 'missing' }

  return match({ isLink: stats.isSymbolicLink(), isFile: stats.isFile() })
    .returnType<LayoutPathEntry>()
    .with({ isLink: true }, () => ({
      kind: 'unsafe',
      reason: 'is a symbolic link',
    }))
    .with({ isFile: true }, () => ({ kind: 'file' }))
    .otherwise(() => ({ kind: 'unsafe', reason: 'is not a regular file' }))
}

interface WriteFileAtomicallyInput {
  path: string
  content: string
}

async function writeFileAtomically({
  path,
  content,
}: WriteFileAtomicallyInput) {
  const directory = dirname(path)
  const tempPath = join(directory, `.${basename(path)}.${randomUUID()}.tmp`)
  await mkdir(directory, { recursive: true })
  const file = await open(tempPath, 'wx')
  try {
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(tempPath, path)
  } catch (error) {
    await rm(tempPath, { force: true })
    throw error
  }
}
