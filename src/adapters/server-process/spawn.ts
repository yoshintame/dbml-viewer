import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ReviewPaths } from '#src/features/review/index'
import type { ServerProcess } from '#src/ports'

interface CreateServerProcessInput {
  serverEntry: URL
  port: number
  paths: ReviewPaths
  logPath: string
}

export function createServerProcess({
  serverEntry,
  port,
  paths,
  logPath,
}: CreateServerProcessInput) {
  return {
    start: () => {
      mkdirSync(dirname(logPath), { recursive: true, mode: 0o700 })
      const log = openSync(logPath, 'a', 0o600)
      try {
        const child = Bun.spawn(
          [
            process.execPath,
            fileURLToPath(serverEntry),
            '--port',
            String(port),
            '--state-dir',
            paths.stateDir,
            '--cache-dir',
            paths.layoutCacheDir,
          ],
          {
            stdio: ['ignore', log, log],
            detached: true,
            cwd: dirname(logPath),
          },
        )
        child.unref()
      } finally {
        closeSync(log)
      }
    },
  } satisfies ServerProcess
}
