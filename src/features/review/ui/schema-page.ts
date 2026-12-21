import { BannerAction, changedBanner } from '#src/features/review/model/banner'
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
  if (banner === null || text === null || id === undefined) return

  const buttons = [
    ...banner.querySelectorAll<HTMLButtonElement>('button[data-action]'),
  ]
  let isBusy = false

  function show(message: string, actions: BannerAction[]) {
    if (banner === null || text === null) return
    text.textContent = message
    for (const button of buttons)
      button.hidden = !actions.some(
        (action) => action === button.dataset['action'],
      )
    banner.hidden = false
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
  events.addEventListener(ReviewEvent.Changed, () => {
    if (!isBusy) show(changedBanner.message, changedBanner.actions)
  })
  events.addEventListener(ReviewEvent.Updated, () => {
    location.reload()
  })
}
