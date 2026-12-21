import { match, P } from 'ts-pattern'

import {
  layoutDbmlFile,
  type LayoutFileOutcome,
  resolveSchemaPath,
} from '#src/features/layout/index'
import { renderSvg } from '#src/features/render/index'
import { getSourceState } from '#src/features/review/model/banner'
import {
  type ReviewOutcome,
  toReviewOutcome,
} from '#src/features/review/model/outcome'
import { getPageState } from '#src/features/review/model/page-state'
import {
  recordUpdate,
  type ReviewEntry,
} from '#src/features/review/model/registry'
import { describeLayoutError } from '#src/features/review/model/schema-file'
import { getSourceHash } from '#src/features/review/model/schema-id'

import type { ReviewDeps } from './deps'
import { findEntry, patchEntry } from './registry'
import { runForSchema } from './schema-state'

const reviewLayoutSeed = 1

interface UpdateSchemaInput {
  id: string
  relayout: boolean
}

export type UpdateResult =
  | { kind: 'unknown-schema' }
  | {
      kind: 'updated'
      entry: ReviewEntry
      outcome: ReviewOutcome
      layoutPath: string | undefined
    }

export function updateSchema(
  deps: ReviewDeps,
  { id, relayout }: UpdateSchemaInput,
): Promise<UpdateResult> {
  return runForSchema(deps, id, async () => {
    const entry = await findEntry(deps, id)
    if (entry === undefined) return { kind: 'unknown-schema' }

    const { outcome, layoutPath, sourceHash } = await runLayout(deps, {
      entry,
      relayout,
    })
    const updatedAt = deps.now()
    const updated = await patchEntry(deps, {
      entry,
      patch: (current) =>
        recordUpdate({
          entry: current,
          outcome,
          layoutPath,
          sourceHash,
          updatedAt,
        }),
    })
    deps.events.publish({
      id,
      state: getPageState({
        entry: updated,
        svg: await deps.store.readDiagram(id),
        state: getSourceState({ entry: updated, sourceHash }),
      }),
    })
    return { kind: 'updated', entry: updated, outcome, layoutPath }
  })
}

interface RunLayoutInput {
  entry: ReviewEntry
  relayout: boolean
}

interface LayoutRun {
  outcome: ReviewOutcome
  layoutPath: string | undefined
  sourceHash: string | undefined
}

async function runLayout(
  deps: ReviewDeps,
  { entry, relayout }: RunLayoutInput,
): Promise<LayoutRun> {
  const source = await deps.sources.read(entry.path)
  if (source === undefined)
    return {
      outcome: { kind: 'failed', reason: `файл схемы ${entry.path} не найден` },
      layoutPath: undefined,
      sourceHash: undefined,
    }

  try {
    const { layoutPath, outcome } = await layoutDbmlFile(deps.layout, {
      schemaPath: resolveSchemaPath({ cwd: '/', path: entry.path }),
      source,
      cacheDir: entry.layoutCache ? deps.layoutCacheDir : undefined,
      seed: reviewLayoutSeed,
      relayout,
    })
    await saveDiagramSvg(deps, { id: entry.id, outcome })
    return {
      outcome: toReviewOutcome(outcome),
      layoutPath,
      sourceHash: getSourceHash(source),
    }
  } catch (error) {
    return {
      outcome: { kind: 'failed', reason: describeLayoutError(error) },
      layoutPath: undefined,
      sourceHash: getSourceHash(source),
    }
  }
}

interface SaveDiagramSvgInput {
  id: string
  outcome: LayoutFileOutcome
}

async function saveDiagramSvg(
  { store }: ReviewDeps,
  { id, outcome }: SaveDiagramSvgInput,
) {
  await match(outcome)
    .with(
      { kind: P.union('unchanged', 'patched', 'laid-out') },
      async ({ diagram: { schema, positions, edges } }) => {
        await store.writeDiagram({
          id,
          svg: renderSvg({ schema, positions, edges }),
        })
      },
    )
    .otherwise(() => Promise.resolve())
}
