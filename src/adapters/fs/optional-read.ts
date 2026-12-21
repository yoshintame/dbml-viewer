import { lstat, readdir, readFile, realpath } from 'node:fs/promises'

import { match } from 'ts-pattern'

export function readOptionalFile(path: string) {
  return unlessMissing(readFile(path, 'utf8'))
}

export function readOptionalDirectory(path: string) {
  return unlessMissing(readdir(path))
}

export function getOptionalRealpath(path: string) {
  return unlessMissing(realpath(path))
}

export function getOptionalLinkStats(path: string) {
  return unlessMissing(lstat(path))
}

async function unlessMissing<Value>(pending: Promise<Value>) {
  return pending.catch((error: unknown) =>
    match(error)
      .with({ code: 'ENOENT' }, () => undefined)
      .otherwise(() => {
        throw error
      }),
  )
}
