import { match } from 'ts-pattern'

import {
  escapeXmlAttribute,
  escapeXmlText,
  renderViewerPage,
} from '#src/features/render/index'

import { type Banner, BannerAction, SourceState } from './banner'
import type { ReviewOutcome } from './outcome'
import { getPageVersion } from './page-state'
import type { ReviewEntry } from './registry'
import {
  getAssetPath,
  getSchemaPagePath,
  homePath,
  reviewAssets,
} from './routes'
import { getSchemaName } from './schema-id'

const stylesheetPath = getAssetPath(reviewAssets.stylesheet)

const actionLabels = {
  [BannerAction.Update]: 'Перерисовать',
  [BannerAction.Retry]: 'Повторить',
  [BannerAction.Relayout]: 'Разложить заново',
} as const satisfies Record<BannerAction, string>

const stateLabels = {
  [SourceState.Current]: 'актуальна',
  [SourceState.Changed]: 'файл изменился',
  [SourceState.Missing]: 'файл не найден',
} as const satisfies Record<SourceState, string>

const emptySvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 1 1"></svg>'

interface RenderReviewPageInput {
  entry: ReviewEntry
  svg: string | undefined
  banner: Banner | undefined
}

export function renderReviewPage({
  entry,
  svg,
  banner,
}: RenderReviewPageInput) {
  const name = getSchemaName(entry.path)
  return renderViewerPage({
    title: name,
    svg: svg ?? emptySvg,
    label: name,
    backHref: homePath,
    slots: {
      styles: [stylesheetPath],
      scripts: [getAssetPath(reviewAssets.schemaPageScript)],
      markup: renderBanner({
        id: entry.id,
        version: getPageVersion(svg),
        banner,
      }),
    },
  })
}

interface RenderBannerInput {
  id: string
  version: string
  banner: Banner | undefined
}

function renderBanner({ id, version, banner }: RenderBannerInput) {
  const buttons = Object.values(BannerAction)
    .map(
      (action) =>
        `<button type="button" data-action="${action}"${banner?.actions.includes(action) === true ? '' : ' hidden'}>${escapeXmlText(actionLabels[action])}</button>`,
    )
    .join('')
  return `<div id="review-banner" role="status" data-schema="${escapeXmlAttribute(id)}" data-version="${escapeXmlAttribute(version)}"${banner === undefined ? ' hidden' : ''}><span id="review-banner-text">${escapeXmlText(banner?.message ?? '')}</span>${buttons}</div>
`
}

export interface HomeItem {
  entry: ReviewEntry
  state: SourceState
}

export interface RegistryHealth {
  invalidReason: string | undefined
  backups: string[]
}

interface RenderHomePageInput {
  items: HomeItem[]
  registry: RegistryHealth
}

export function renderHomePage({ items, registry }: RenderHomePageInput) {
  const notices = getRegistryNotices(registry)
    .map((notice) => `<p class="notice">${escapeXmlText(notice)}</p>`)
    .join('\n')
  const rows = items
    .toSorted((first, second) =>
      getSchemaName(first.entry.path).localeCompare(
        getSchemaName(second.entry.path),
      ),
    )
    .map(
      ({ entry, state }) => `<tr>
<td><a href="${escapeXmlAttribute(getSchemaPagePath(entry.id))}">${escapeXmlText(getSchemaName(entry.path))}</a></td>
<td class="path">${escapeXmlText(entry.path)}</td>
<td>${escapeXmlText(formatUpdatedAt(entry.updatedAt))}</td>
<td class="state-${state}">${escapeXmlText(stateLabels[state])}</td>
<td>${escapeXmlText(entry.outcome === undefined ? '—' : describeOutcome(entry.outcome))}</td>
</tr>`,
    )
    .join('\n')
  const body =
    items.length === 0
      ? '<p>Схем пока нет. Откройте схему командой <code>dbml-viewer open schema.dbml</code>.</p>'
      : `<table>
<thead><tr><th>Схема</th><th>Файл</th><th>Обновлена</th><th>Состояние</th><th>Последнее обновление</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>dbml-viewer</title>
<link rel="stylesheet" href="${escapeXmlAttribute(stylesheetPath)}">
</head>
<body class="review-home">
<h1>dbml-viewer</h1>
${notices}
${body}
</body>
</html>
`
}

function getRegistryNotices({ invalidReason, backups }: RegistryHealth) {
  return [
    ...(invalidReason === undefined
      ? []
      : [
          `Файл реестра не читается (${invalidReason}). При следующем open он будет сохранён как registry.json.broken-<время>, а реестр начнётся заново.`,
        ]),
    ...backups.map(
      (backup) =>
        `Нечитаемый реестр сохранён как ${backup}; схемы из него нужно открыть заново. Удалите файл, когда он не нужен.`,
    ),
  ]
}

function formatUpdatedAt(updatedAt: string | undefined) {
  return updatedAt === undefined
    ? '—'
    : `${updatedAt.slice(0, 19).replace('T', ' ')} UTC`
}

function describeOutcome(outcome: ReviewOutcome) {
  return match(outcome)
    .with({ kind: 'unchanged' }, () => 'без изменений')
    .with({ kind: 'patched' }, ({ steps }) =>
      [
        'правка',
        ...Object.entries(steps).map(([kind, count]) => `${kind} ${count}`),
      ].join(' · '),
    )
    .with({ kind: 'laid-out' }, () => 'разложена с нуля')
    .with(
      { kind: 'too-many-changes' },
      ({ changedTables, tables }) =>
        `не доставлено: изменилось ${changedTables} из ${tables} таблиц`,
    )
    .with({ kind: 'invalid-layout-file' }, () => 'файл раскладки не читается')
    .with({ kind: 'unsafe-layout-path' }, () => 'небезопасный путь раскладки')
    .with({ kind: 'failed' }, () => 'ошибка')
    .exhaustive()
}

export function renderLoginRequiredPage() {
  return renderNoticePage({
    title: 'dbml-viewer: нужен вход',
    body: '<p>Эта страница открывается только по ссылке с ключом. Запустите <code>dbml-viewer open schema.dbml</code> (или <code>dbml-viewer server status</code>) и откройте ссылку, которую он напечатает.</p>',
  })
}

export function renderLoginRedirectPage(path: string) {
  const target = escapeXmlAttribute(path)
  return renderNoticePage({
    title: 'dbml-viewer',
    head: `<meta http-equiv="refresh" content="0; url=${target}">`,
    body: `<p><a href="${target}">Открыть</a></p>`,
  })
}

interface RenderNoticePageInput {
  title: string
  head?: string
  body: string
}

function renderNoticePage({ title, head = '', body }: RenderNoticePageInput) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>${escapeXmlText(title)}</title>
${head}
</head>
<body>
${body}
</body>
</html>
`
}
