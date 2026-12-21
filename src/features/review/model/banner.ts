import { match } from 'ts-pattern'

import type { ReviewEntry } from './registry'

export enum SourceState {
  Current = 'current',
  Changed = 'changed',
  Missing = 'missing',
}

interface GetSourceStateInput {
  entry: ReviewEntry
  sourceHash: string | undefined
}

export function getSourceState({ entry, sourceHash }: GetSourceStateInput) {
  if (sourceHash === undefined) return SourceState.Missing
  return sourceHash === entry.sourceHash
    ? SourceState.Current
    : SourceState.Changed
}

export enum BannerAction {
  Update = 'update',
  Retry = 'retry',
  Relayout = 'relayout',
}

export interface Banner {
  message: string
  actions: BannerAction[]
}

const changedBanner: Banner = {
  message: 'Файл изменился',
  actions: [BannerAction.Update],
}

interface GetBannerInput {
  entry: ReviewEntry
  state: SourceState
}

export function getBanner({
  entry,
  state,
}: GetBannerInput): Banner | undefined {
  const layoutPath = entry.layoutPath ?? 'рядом со схемой'
  return match({ state, outcome: entry.outcome })
    .returnType<Banner | undefined>()
    .with({ state: SourceState.Missing }, () => ({
      message: `Файл схемы не найден: ${entry.path}. Показана последняя отрисованная версия.`,
      actions: [],
    }))
    .with(
      { state: SourceState.Current, outcome: { kind: 'too-many-changes' } },
      () => undefined,
    )
    .with(
      { outcome: { kind: 'too-many-changes' } },
      ({ outcome: { changedTables, tables } }) => ({
        message: `Изменилось ${changedTables} из ${tables} таблиц — больше трети, правка не доставлена в раскладку. Показана прежняя версия.`,
        actions: [BannerAction.Relayout],
      }),
    )
    .with(
      { outcome: { kind: 'invalid-layout-file' } },
      ({ outcome: { reason } }) => ({
        message: `Файл раскладки ${layoutPath} не читается этой версией (${reason}). Он не перезаписывается: исправьте или удалите его сами.`,
        actions: [BannerAction.Retry],
      }),
    )
    .with(
      { outcome: { kind: 'unsafe-layout-path' } },
      ({ outcome: { reason } }) => ({
        message: `Путь раскладки ${layoutPath} — ${describeUnsafeReason(reason)}: файл не читается и не пишется. Замените его обычным файлом или откройте схему с --layout-cache.`,
        actions: [BannerAction.Retry],
      }),
    )
    .with({ outcome: { kind: 'failed' } }, ({ outcome: { reason } }) => ({
      message: `Раскладка не обновлена: ${reason}`,
      actions: [BannerAction.Retry],
    }))
    .with({ state: SourceState.Current }, () => undefined)
    .with({ state: SourceState.Changed }, () => changedBanner)
    .exhaustive()
}

function describeUnsafeReason(reason: string) {
  return match(reason)
    .with('is a symbolic link', () => 'символическая ссылка')
    .with('is not a regular file', () => 'не обычный файл')
    .otherwise(() => reason)
}
