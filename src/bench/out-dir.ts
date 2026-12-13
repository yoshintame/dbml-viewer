import { existsSync } from 'node:fs'
import { mkdir, readdir, realpath, rm } from 'node:fs/promises'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path'

export const benchMarkerFile = '.dbml-viewer-bench'

const repoOutDir = resolve(import.meta.dir, '../../out')

interface PrepareBenchOutDirInput {
  outDir: string
  allowedRoot?: string
}

export async function prepareBenchOutDir({
  outDir,
  allowedRoot = repoOutDir,
}: PrepareBenchOutDirInput) {
  if (!(await isSafeToWipe({ outDir, allowedRoot })))
    throw new Error(
      `Refusing to wipe ${resolve(outDir)}: bench output goes under ${allowedRoot}, into a new or empty directory, or into a directory with the ${benchMarkerFile} file of an earlier bench run`,
    )
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })
  await Bun.write(join(outDir, benchMarkerFile), '')
}

interface IsSafeToWipeInput {
  outDir: string
  allowedRoot: string
}

async function isSafeToWipe({ outDir, allowedRoot }: IsSafeToWipeInput) {
  const fromRoot = relative(
    await resolveExistingPath(allowedRoot),
    await resolveExistingPath(outDir),
  )
  const isInsideRoot = fromRoot.startsWith('..') ? false : !isAbsolute(fromRoot)
  if (isInsideRoot) return true
  const entries = existsSync(outDir) ? await readdir(outDir) : []
  return entries.length === 0 ? true : entries.includes(benchMarkerFile)
}

async function resolveExistingPath(path: string): Promise<string> {
  const absolute = resolve(path)
  if (existsSync(absolute)) return realpath(absolute)
  const parent = dirname(absolute)
  if (parent === absolute) return absolute
  return join(await resolveExistingPath(parent), basename(absolute))
}
