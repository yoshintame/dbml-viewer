import { sep } from 'node:path'

import { quoteShellArgument } from '#src/shared/shell/index'

export type CliInvocation = (command: string) => string

interface GetCliInvocationInput {
  entryPath: string
  packageScript: string | undefined
}

export function getCliInvocation({
  entryPath,
  packageScript,
}: GetCliInvocationInput): CliInvocation {
  return (command) => {
    if (entryPath.split(sep).includes('node_modules'))
      return `dbml-viewer ${command}`
    if (packageScript === command) return `bun run ${command}`
    return `bun ${quoteShellArgument(entryPath)} ${command}`
  }
}
