import { describe, expect, test } from 'bun:test'

import { buildClientAssets } from '#src/server/assets'

describe('client assets', () => {
  test('the schema page script and the stylesheet build from the sources next to the module', async () => {
    const assets = await buildClientAssets([
      new URL('../src/features/review/ui/schema-page.ts', import.meta.url),
      new URL('../src/features/review/ui/review.css', import.meta.url),
    ])

    expect([...assets.keys()].toSorted()).toStrictEqual([
      'review.css',
      'schema-page.js',
    ])
    const script = assets.get('schema-page.js')
    expect(script?.contentType).toStartWith('text/javascript')
    expect(script?.body).toContain('review-banner')
    expect(script?.body).toContain('EventSource')
    expect(script?.body).not.toContain('Файл изменился')
    expect(script?.body).not.toContain('import ')
    const stylesheet = assets.get('review.css')
    expect(stylesheet?.contentType).toStartWith('text/css')
    expect(stylesheet?.body).toContain('--review-bg')
  })
})
