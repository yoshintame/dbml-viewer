import { type Banner, BannerAction } from '#src/features/review/model/banner'
import { parsePageState } from '#src/features/review/model/page-state'
import {
  getSchemaEventsPath,
  getSchemaUpdatePath,
  ReviewEvent,
} from '#src/features/review/model/routes'

const updatingMessage = 'Обновляю раскладку…'

startReviewBanner()

function startReviewBanner() {
  const banner = document.querySelector<HTMLElement>('#review-banner')
  const text = document.querySelector<HTMLElement>('#review-banner-text')
  const id = banner?.dataset['schema']
  const version = banner?.dataset['version']
  if (banner === null || text === null || id === undefined) return

  const buttons = [
    ...banner.querySelectorAll<HTMLButtonElement>('button[data-action]'),
  ]
  let isBusy = false

  function show(shown: Banner | undefined) {
    if (banner === null || text === null) return
    text.textContent = shown?.message ?? ''
    for (const button of buttons)
      button.hidden = !(shown?.actions ?? []).some(
        (action) => action === button.dataset['action'],
      )
    banner.hidden = shown === undefined
  }

  async function update(relayout: boolean) {
    if (isBusy || text === null || id === undefined) return
    isBusy = true
    for (const button of buttons) button.disabled = true
    text.textContent = updatingMessage
    try {
      await fetch(getSchemaUpdatePath(id), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ relayout }),
      })
    } finally {
      location.reload()
    }
  }

  for (const button of buttons)
    button.addEventListener('click', () => {
      void update(button.dataset['action'] === BannerAction.Relayout)
    })

  const events = new EventSource(getSchemaEventsPath(id))
  events.addEventListener(ReviewEvent.State, (event: MessageEvent<unknown>) => {
    if (isBusy || typeof event.data !== 'string') return
    const state = parsePageState(event.data)
    if (state === undefined) return
    if (state.version === version) show(state.banner)
    else location.reload()
  })
}
