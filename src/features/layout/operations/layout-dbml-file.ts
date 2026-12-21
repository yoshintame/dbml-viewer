import { match } from 'ts-pattern'

import type { Positions } from '#src/features/layout/model/geometry/index'
import type { Metrics } from '#src/features/layout/model/metrics/index'
import { pinnedConfig } from '#src/features/layout/model/pinned/index'
import type { RoutedEdge } from '#src/features/layout/model/routing/index'
import {
  type AbsolutePath,
  getLayoutFilePath,
  getPatchBase,
  getSavedClusters,
  getSavedPositions,
  type LayoutStep,
  planLayoutUpdate,
  type SavedLayout,
  type SavedLayoutWrite,
  toSavedLayout,
  withStableClusterIds,
} from '#src/features/layout/model/saved/index'
import { parseDbml, type Schema } from '#src/features/schema/index'
import type { DiagramStore, EvaluationPool } from '#src/ports'

import { insertPinned } from './insert-pinned'
import { type LayoutDeps, layoutSchema } from './layout-schema'

export interface LayoutFileDeps extends LayoutDeps {
  store: DiagramStore
}

export enum LayoutStart {
  NoLayoutFile = 'no-layout-file',
  Relayout = 'relayout',
}

interface LayoutDbmlFileInput {
  schemaPath: AbsolutePath
  source?: string
  cacheDir: string | undefined
  seed: number
  relayout: boolean
}

interface LayoutFileReport {
  layoutPath: string
  outcome: LayoutFileOutcome
}

interface RoutedDiagram {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
  metrics: Metrics
  score: number
}

export type LayoutFileOutcome =
  | { kind: 'unchanged'; diagram: RoutedDiagram }
  | { kind: 'patched'; diagram: RoutedDiagram; steps: LayoutStep[] }
  | { kind: 'laid-out'; diagram: RoutedDiagram; start: LayoutStart }
  | {
      kind: 'too-many-changes'
      steps: LayoutStep[]
      changedTables: number
      tables: number
    }
  | { kind: 'invalid-layout-file'; reason: string }
  | { kind: 'unsafe-layout-path'; reason: string }

export async function layoutDbmlFile(
  deps: LayoutFileDeps,
  { schemaPath, source, cacheDir, seed, relayout }: LayoutDbmlFileInput,
): Promise<LayoutFileReport> {
  const layoutPath = getLayoutFilePath({ schemaPath, cacheDir })
  return {
    layoutPath,
    outcome: await layoutSchemaFile(deps, {
      schemaPath,
      source: source ?? (await deps.store.readSchemaSource(schemaPath)),
      layoutPath,
      seed,
      relayout,
    }),
  }
}

interface LayoutSchemaFileInput {
  schemaPath: AbsolutePath
  source: string
  layoutPath: string
  seed: number
  relayout: boolean
}

async function layoutSchemaFile(
  deps: LayoutFileDeps,
  { schemaPath, source, layoutPath, seed, relayout }: LayoutSchemaFileInput,
): Promise<LayoutFileOutcome> {
  const schema = parseDbml({ name: getSchemaName(schemaPath), source })
  const read = await deps.store.readSavedLayout(layoutPath)

  return match({ read, relayout })
    .returnType<Promise<LayoutFileOutcome> | LayoutFileOutcome>()
    .with({ read: { kind: 'unsafe' } }, ({ read: { reason } }) => ({
      kind: 'unsafe-layout-path',
      reason,
    }))
    .with({ relayout: true }, () =>
      layOutFromScratch(deps, {
        schema,
        layoutPath,
        seed,
        start: LayoutStart.Relayout,
      }),
    )
    .with({ read: { kind: 'missing' } }, () =>
      layOutFromScratch(deps, {
        schema,
        layoutPath,
        seed,
        start: LayoutStart.NoLayoutFile,
      }),
    )
    .with({ read: { kind: 'invalid' } }, ({ read: { reason } }) => ({
      kind: 'invalid-layout-file',
      reason,
    }))
    .with({ read: { kind: 'found' } }, ({ read: { layout } }) =>
      updateSavedLayout(deps, { schema, saved: layout, layoutPath }),
    )
    .exhaustive()
}

interface LayOutFromScratchInput {
  schema: Schema
  layoutPath: string
  seed: number
  start: LayoutStart
}

async function layOutFromScratch(
  deps: LayoutFileDeps,
  { schema, layoutPath, seed, start }: LayOutFromScratchInput,
): Promise<LayoutFileOutcome> {
  const result = await layoutSchema(deps, { schema, seed })
  const laidOut = { ...schema, clusters: withStableClusterIds(result.clusters) }
  const written = await deps.store.writeSavedLayout({
    path: layoutPath,
    layout: toSavedLayout({
      schema: laidOut,
      positions: result.positions,
      seed,
    }),
  })
  return getWrittenOutcome({
    written,
    outcome: {
      kind: 'laid-out',
      start,
      diagram: {
        schema: laidOut,
        positions: result.positions,
        edges: result.edges,
        metrics: result.metrics,
        score: result.score.total,
      },
    },
  })
}

interface GetWrittenOutcomeInput {
  written: SavedLayoutWrite
  outcome: LayoutFileOutcome
}

function getWrittenOutcome({
  written,
  outcome,
}: GetWrittenOutcomeInput): LayoutFileOutcome {
  return match(written)
    .returnType<LayoutFileOutcome>()
    .with({ kind: 'written' }, () => outcome)
    .with({ kind: 'unsafe' }, ({ reason }) => ({
      kind: 'unsafe-layout-path',
      reason,
    }))
    .exhaustive()
}

interface UpdateSavedLayoutInput {
  schema: Schema
  saved: SavedLayout
  layoutPath: string
}

async function updateSavedLayout(
  deps: LayoutFileDeps,
  { schema, saved, layoutPath }: UpdateSavedLayoutInput,
): Promise<LayoutFileOutcome> {
  return match(planLayoutUpdate({ schema, saved }))
    .with({ kind: 'unchanged' }, async () => ({
      kind: 'unchanged' as const,
      diagram: await routeDiagram(deps, {
        schema: { ...schema, clusters: getSavedClusters(saved) },
        positions: getSavedPositions(saved),
      }),
    }))
    .with({ kind: 'relayout' }, ({ steps, changedTables, tables }) => ({
      kind: 'too-many-changes' as const,
      steps,
      changedTables,
      tables,
    }))
    .with({ kind: 'patch' }, async ({ steps }) => {
      const base = getPatchBase({ schema, saved, steps })
      const framed = { ...schema, clusters: base.clusters }
      const positions =
        base.insertIds.length === 0
          ? base.positions
          : (
              await insertPinned(deps, {
                schema: framed,
                base: base.positions,
                tableIds: base.insertIds,
                shortlistSize: pinnedConfig.shortlistSize,
              })
            ).positions
      const diagram = await routeDiagram(deps, { schema: framed, positions })
      const written = await deps.store.writeSavedLayout({
        path: layoutPath,
        layout: toSavedLayout({ schema: framed, positions, seed: saved.seed }),
      })
      return getWrittenOutcome({
        written,
        outcome: { kind: 'patched', diagram, steps },
      })
    })
    .exhaustive()
}

interface RouteDiagramInput {
  schema: Schema
  positions: Positions
}

async function routeDiagram(
  { pool }: { pool: EvaluationPool },
  { schema, positions }: RouteDiagramInput,
): Promise<RoutedDiagram> {
  const [routed] = await pool.evaluatePositions({
    schema,
    layouts: [positions],
  })
  if (routed === undefined) throw new Error('The pool routed no layout')
  return {
    schema,
    positions,
    edges: routed.edges,
    metrics: routed.metrics,
    score: routed.total,
  }
}

function getSchemaName(schemaPath: string) {
  return (
    schemaPath
      .split('/')
      .at(-1)
      ?.replace(/\.dbml$/, '') ?? 'schema'
  )
}
