import { z } from 'zod/mini'

import { hashText } from '#src/shared/random/index'

import { BannerAction, getBanner, type SourceState } from './banner'
import type { ReviewEntry } from './registry'

const pageStateSchema = z.object({
  version: z.string(),
  banner: z.optional(
    z.object({ message: z.string(), actions: z.array(z.enum(BannerAction)) }),
  ),
})

export type SchemaPageState = z.infer<typeof pageStateSchema>

export interface SchemaSnapshot {
  entry: ReviewEntry
  svg: string | undefined
  state: SourceState
}

export function getPageVersion(svg: string | undefined) {
  return hashText(svg ?? '')
}

export function getPageState({
  entry,
  svg,
  state,
}: SchemaSnapshot): SchemaPageState {
  return {
    version: getPageVersion(svg),
    banner: getBanner({ entry, state }),
  }
}

export function serializePageState(state: SchemaPageState) {
  return JSON.stringify(state)
}

export function parsePageState(data: string) {
  try {
    return pageStateSchema.safeParse(JSON.parse(data)).data
  } catch {
    return undefined
  }
}
