import { match } from 'ts-pattern'
import { z } from 'zod'

import {
  countLayoutSteps,
  type LayoutFileOutcome,
  LayoutStart,
} from '#src/features/layout/index'

export const reviewOutcomeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unchanged') }),
  z.object({
    kind: z.literal('patched'),
    steps: z.record(z.string(), z.number()),
  }),
  z.object({ kind: z.literal('laid-out'), start: z.enum(LayoutStart) }),
  z.object({
    kind: z.literal('too-many-changes'),
    changedTables: z.number(),
    tables: z.number(),
  }),
  z.object({ kind: z.literal('invalid-layout-file'), reason: z.string() }),
  z.object({ kind: z.literal('unsafe-layout-path'), reason: z.string() }),
  z.object({ kind: z.literal('failed'), reason: z.string() }),
])

export type ReviewOutcome = z.infer<typeof reviewOutcomeSchema>

export function toReviewOutcome(outcome: LayoutFileOutcome): ReviewOutcome {
  return match(outcome)
    .returnType<ReviewOutcome>()
    .with({ kind: 'unchanged' }, () => ({ kind: 'unchanged' }))
    .with({ kind: 'patched' }, ({ steps }) => ({
      kind: 'patched',
      steps: Object.fromEntries(
        Object.entries(countLayoutSteps(steps)).filter(([kind, count]) =>
          kind === 'keep' ? false : count > 0,
        ),
      ),
    }))
    .with({ kind: 'laid-out' }, ({ start }) => ({ kind: 'laid-out', start }))
    .with({ kind: 'too-many-changes' }, ({ changedTables, tables }) => ({
      kind: 'too-many-changes',
      changedTables,
      tables,
    }))
    .with({ kind: 'invalid-layout-file' }, ({ reason }) => ({
      kind: 'invalid-layout-file',
      reason,
    }))
    .with({ kind: 'unsafe-layout-path' }, ({ reason }) => ({
      kind: 'unsafe-layout-path',
      reason,
    }))
    .exhaustive()
}

export function isDeliveredOutcome(outcome: ReviewOutcome) {
  return match(outcome)
    .with(
      { kind: 'unchanged' },
      { kind: 'patched' },
      { kind: 'laid-out' },
      () => true,
    )
    .otherwise(() => false)
}
