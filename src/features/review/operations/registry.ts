import {
  getRegistryBackupSuffix,
  getRegistryEntries,
  putEntry,
  type ReviewEntry,
} from '#src/features/review/model/registry'
import type { ReviewStore } from '#src/ports'
import type { KeyedQueue } from '#src/shared/serial/index'

const registryKey = 'registry'

export async function readEntries({ store }: { store: ReviewStore }) {
  return getRegistryEntries(await store.readRegistry())
}

export async function findEntry(deps: { store: ReviewStore }, id: string) {
  return (await readEntries(deps)).find((entry) => entry.id === id)
}

interface ChangeEntriesDeps {
  store: ReviewStore
  queue: KeyedQueue
  now: () => Date
  log: (message: string) => void
}

export function changeEntries<Result>(
  deps: ChangeEntriesDeps,
  change: (entries: ReviewEntry[]) => {
    entries: ReviewEntry[]
    result: Result
  },
) {
  return deps.queue.run(registryKey, async () => {
    const read = await deps.store.readRegistry()
    if (read.kind === 'invalid') {
      const backupPath = await deps.store.backUpRegistry(
        getRegistryBackupSuffix(deps.now()),
      )
      deps.log(
        `The unreadable registry was moved to ${backupPath} and a new one is started: ${read.reason}`,
      )
    }
    const { entries, result } = change(getRegistryEntries(read))
    await deps.store.writeRegistry(entries)
    return result
  })
}

interface PatchEntryInput {
  entry: ReviewEntry
  patch: (current: ReviewEntry) => ReviewEntry
}

export function patchEntry(
  deps: ChangeEntriesDeps,
  { entry, patch }: PatchEntryInput,
) {
  return changeEntries(deps, (entries) => {
    const patched = patch(
      entries.find((current) => current.id === entry.id) ?? entry,
    )
    return { entries: putEntry(entries, patched), result: patched }
  })
}
