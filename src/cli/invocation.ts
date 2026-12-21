import { realpathSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

import { quoteShellArgument } from '#src/shared/shell/index'

export type CliInvocation = (command: string) => string

export interface GlobalInstallDirs {
  miseInstalls: string
  bunGlobal: string
}

interface GetGlobalInstallDirsInput {
  env: Record<string, string | undefined>
  home: string
}

export function getGlobalInstallDirs({
  env,
  home,
}: GetGlobalInstallDirsInput): GlobalInstallDirs {
  const dataHome = env['XDG_DATA_HOME'] ?? join(home, '.local', 'share')
  return {
    miseInstalls: join(
      env['MISE_DATA_DIR'] ?? join(dataHome, 'mise'),
      'installs',
    ),
    bunGlobal: join(
      env['BUN_INSTALL'] ?? join(home, '.bun'),
      'install',
      'global',
    ),
  }
}

interface GetCliInvocationInput {
  entryPath: string
  packageScript: string | undefined
  globalInstallDirs: GlobalInstallDirs
}

export function getCliInvocation({
  entryPath,
  packageScript,
  globalInstallDirs,
}: GetCliInvocationInput): CliInvocation {
  const isGlobal = isGlobalInstall({ entryPath, globalInstallDirs })
  return (command) => {
    if (isGlobal) return `dbml-viewer ${command}`
    if (packageScript === command) return `bun run ${command}`
    return `bun ${quoteShellArgument(entryPath)} ${command}`
  }
}

interface IsGlobalInstallInput {
  entryPath: string
  globalInstallDirs: GlobalInstallDirs
}

function isGlobalInstall({
  entryPath,
  globalInstallDirs: { miseInstalls, bunGlobal },
}: IsGlobalInstallInput) {
  const path = resolveRealPath(entryPath)
  const [miseTool] = getSegmentsInside({
    dir: resolveRealPath(miseInstalls),
    path,
  })
  return (
    getSegmentsInside({ dir: resolveRealPath(bunGlobal), path }).length > 0 ||
    miseTool?.startsWith('npm-') === true
  )
}

function resolveRealPath(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

interface GetSegmentsInsideInput {
  dir: string
  path: string
}

function getSegmentsInside({ dir, path }: GetSegmentsInsideInput) {
  if (!isAbsolute(path)) return []
  const inner = relative(dir, path)
  if (inner === '' || inner === '..' || inner.startsWith(`..${sep}`)) return []
  if (isAbsolute(inner)) return []
  return inner.split(sep)
}
