import { omit } from 'es-toolkit'
import { z } from 'zod'

import { parseJsonFile } from './json'
import {
  isDeliveredOutcome,
  type ReviewOutcome,
  reviewOutcomeSchema,
} from './outcome'
import { getSchemaId } from './schema-id'

const registryVersion = 1

const reviewEntrySchema = z.object({
  id: z.string(),
  path: z.string(),
  realPath: z.string().optional(),
  layoutCache: z.boolean(),
  layoutPath: z.string().optional(),
  sourceHash: z.string().optional(),
  updatedAt: z.string().optional(),
  outcome: reviewOutcomeSchema.optional(),
})

export type ReviewEntry = z.infer<typeof reviewEntrySchema>

const registryFileSchema = z.object({
  version: z.literal(registryVersion),
  schemas: z.array(reviewEntrySchema),
})

export type RegistryRead =
  | { kind: 'found'; entries: ReviewEntry[] }
  | { kind: 'missing' }
  | { kind: 'invalid'; reason: string }

export function parseRegistry(source: string): RegistryRead {
  const parsed = parseJsonFile(source, registryFileSchema)
  return parsed.kind === 'valid'
    ? { kind: 'found', entries: parsed.value.schemas }
    : parsed
}

export function serializeRegistry(entries: ReviewEntry[]) {
  return `${JSON.stringify(
    {
      version: registryVersion,
      schemas: entries.toSorted((first, second) =>
        first.id.localeCompare(second.id),
      ),
    },
    null,
    2,
  )}\n`
}

export function getRegistryEntries(read: RegistryRead) {
  return read.kind === 'found' ? read.entries : []
}

interface AddSchemaInput {
  entries: ReviewEntry[]
  path: string
  realPath?: string
  layoutCache: boolean
}

export function addSchema({
  entries,
  path,
  realPath = path,
  layoutCache,
}: AddSchemaInput) {
  const id = getSchemaId(path)
  const existing = entries.find((entry) => entry.id === id)
  const fields = {
    path,
    ...(realPath === path ? {} : { realPath }),
    layoutCache,
  }
  const entry: ReviewEntry =
    existing === undefined
      ? { id, ...fields }
      : { ...omit(existing, ['realPath']), ...fields }
  return { entry, entries: putEntry(entries, entry) }
}

export function getWatchedPath(entry: ReviewEntry) {
  return entry.realPath ?? entry.path
}

interface RecordUpdateInput {
  entry: ReviewEntry
  outcome: ReviewOutcome
  layoutPath: string | undefined
  sourceHash: string | undefined
  updatedAt: Date
}

export function recordUpdate({
  entry,
  outcome,
  layoutPath,
  sourceHash,
  updatedAt,
}: RecordUpdateInput): ReviewEntry {
  return {
    ...entry,
    outcome,
    updatedAt: updatedAt.toISOString(),
    ...(layoutPath === undefined ? {} : { layoutPath }),
    ...(isDeliveredOutcome(outcome) ? { sourceHash } : {}),
  }
}

export function putEntry(entries: ReviewEntry[], entry: ReviewEntry) {
  return [...entries.filter((other) => other.id !== entry.id), entry]
}

export function getRegistryBackupSuffix(date: Date) {
  return date.toISOString().replaceAll(':', '-')
}
