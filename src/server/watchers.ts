import { type FSWatcher, watch } from 'node:fs'
import { basename, dirname } from 'node:path'

import { noop } from 'es-toolkit'
import { match, P } from 'ts-pattern'

interface CreateSchemaWatchersInput {
  debounceMs: number
  retryDelaysMs: number[]
  onChange: (id: string) => void
}

interface WatchedSchema {
  id: string
  path: string
  watcher: FSWatcher | undefined
  debounce: ReturnType<typeof setTimeout> | undefined
  retry: ReturnType<typeof setTimeout> | undefined
  failures: number
}

export function createSchemaWatchers({
  debounceMs,
  retryDelaysMs,
  onChange,
}: CreateSchemaWatchersInput) {
  const watchedById = new Map<string, WatchedSchema>()

  function watchSchema({ id, path }: { id: string; path: string }) {
    const existing = watchedById.get(id)
    match(existing)
      .with({ path, watcher: P.nonNullable }, noop)
      .with({ path }, (waiting) => {
        clearTimeout(waiting.retry)
        waiting.retry = undefined
        arm(waiting)
      })
      .otherwise(() => {
        unwatch(id)
        const watched: WatchedSchema = {
          id,
          path,
          watcher: undefined,
          debounce: undefined,
          retry: undefined,
          failures: 0,
        }
        watchedById.set(id, watched)
        arm(watched)
      })
  }

  function arm(watched: WatchedSchema) {
    const name = basename(watched.path)
    const watcher = tryWatch(dirname(watched.path), (filename) => {
      if (filename === null || basename(filename) === name) notify(watched)
    })
    if (watcher === undefined) {
      scheduleRetry(watched)
      return
    }
    watcher.on('error', () => {
      watcher.close()
      watched.watcher = undefined
      scheduleRetry(watched)
    })
    watched.watcher = watcher
    if (watched.failures > 0) notify(watched)
    watched.failures = 0
  }

  function notify(watched: WatchedSchema) {
    clearTimeout(watched.debounce)
    watched.debounce = setTimeout(() => {
      watched.debounce = undefined
      if (watchedById.get(watched.id) === watched) onChange(watched.id)
    }, debounceMs)
  }

  function scheduleRetry(watched: WatchedSchema) {
    const delayMs =
      retryDelaysMs[Math.min(watched.failures, retryDelaysMs.length - 1)] ?? 0
    watched.failures += 1
    clearTimeout(watched.retry)
    watched.retry = setTimeout(() => {
      watched.retry = undefined
      if (watchedById.get(watched.id) === watched) arm(watched)
    }, delayMs)
    watched.retry.unref()
  }

  function unwatch(id: string) {
    const watched = watchedById.get(id)
    if (watched === undefined) return
    clearTimeout(watched.debounce)
    clearTimeout(watched.retry)
    watched.watcher?.close()
    watchedById.delete(id)
  }

  function close() {
    for (const id of watchedById.keys()) unwatch(id)
  }

  return { watchSchema, unwatch, close }
}

function tryWatch(
  directory: string,
  onEvent: (filename: string | null) => void,
) {
  try {
    return watch(directory, { persistent: false }, (_event, filename) => {
      onEvent(filename)
    })
  } catch {
    return undefined
  }
}
