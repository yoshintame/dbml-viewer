import { describe, expect, test } from 'bun:test'

import { createReviewEventHub } from '#src/adapters/review-events/index'
import {
  addSchema,
  getHealthProof,
  getLoginKey,
  getPageVersion,
  getSessionValue,
  getSourceHash,
  publishSchemaState,
  type ReviewEntry,
  type SchemaPageState,
} from '#src/features/review/index'
import { createRequestHandler } from '#src/server/routes'

import {
  createMemorySources,
  createMemoryStore,
  createReviewDeps,
  getEntries,
  savedLayoutOf,
} from './review-support'

const port = 4999
const secrets = {
  token: 'secret-token-of-the-test-server-0123456789',
  secret: 'session-secret-of-the-test-server-0123456789',
}
const shopPath = '/work/shop.dbml'
const shopSource = 'Table shop { id int }'
const entry: ReviewEntry = {
  ...addSchema({ entries: [], path: shopPath, layoutCache: false }).entry,
  sourceHash: getSourceHash(shopSource),
}
const health = { name: 'dbml-viewer', version: '1', pid: 1 }
const session = {
  cookie: `dbml-viewer-session-${port}=${getSessionValue(secrets.secret)}`,
}
const pageOrigin = { ...session, origin: `http://localhost:${port}` }
const authorized = { authorization: `Bearer ${secrets.token}` }

interface CreateHandlerInput {
  subscribe?: (
    id: string,
    listener: (state: SchemaPageState) => void,
  ) => () => void
}

function createHandler({
  subscribe = () => () => undefined,
}: CreateHandlerInput = {}) {
  const review = createReviewDeps({
    sources: createMemorySources({ [shopPath]: shopSource }),
    savedLayout: savedLayoutOf(shopSource),
    store: createMemoryStore([entry]),
  })
  const shutdowns: string[] = []
  const handle = createRequestHandler({
    review,
    subscribe,
    shutdown: () => {
      shutdowns.push('shutdown')
    },
    assets: new Map([
      [
        'schema-page.js',
        { body: 'console.log(1)', contentType: 'text/javascript' },
      ],
    ]),
    secrets,
    health,
    getPort: () => port,
    heartbeatMs: 1000,
  })
  return {
    review,
    shutdowns,
    request: (path: string, init: RequestInit & { host?: string } = {}) => {
      const headers = new Headers(init.headers)
      headers.set('host', init.host ?? `localhost:${port}`)
      return handle({
        request: new Request(`http://localhost:${port}${path}`, {
          ...init,
          headers,
        }),
        keepOpen: () => undefined,
      })
    },
  }
}

function collectStateEvents(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const done = (async () => {
    for (;;) {
      const { value, done: isDone } = await reader.read()
      if (isDone) return
      text += decoder.decode(value)
    }
  })()
  return {
    count: async () => {
      await Bun.sleep(20)
      return text.match(/event: state\n/g)?.length ?? 0
    },
    stop: async () => {
      await reader.cancel()
      await done
    },
  }
}

function post(
  body: unknown,
  headers: Record<string, string> = {},
): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }
}

describe('review routes', () => {
  test('mutating requests need the token', async () => {
    const { request, review, shutdowns } = createHandler()

    expect(
      (await request('/api/schemas', post({ path: shopPath }))).status,
    ).toBe(401)
    expect(
      (
        await request(
          '/api/schemas',
          post({ path: shopPath }, { authorization: 'Bearer wrong' }),
        )
      ).status,
    ).toBe(401)
    expect(
      (await request(`/api/schemas/${entry.id}/update`, post({}))).status,
    ).toBe(401)
    expect((await request('/api/shutdown', post({}))).status).toBe(401)
    expect(await getEntries(review.store)).toStrictEqual([entry])
    expect(shutdowns).toStrictEqual([])
  })

  test('registration runs the operation, watches the schema and returns the outcome and the login URL', async () => {
    const { request, review } = createHandler()

    const response = await request(
      '/api/schemas',
      post({ path: shopPath }, authorized),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toStrictEqual({
      id: entry.id,
      url: `http://localhost:${port}/s/${entry.id}?key=${getLoginKey(secrets.secret)}`,
      layoutPath: '/work/shop.layout.json',
      outcome: { kind: 'unchanged' },
    })
    expect(review.watched).toStrictEqual([{ id: entry.id, path: shopPath }])
  })

  test('a rejected path is 422 and a malformed body 400', async () => {
    const { request } = createHandler()

    const rejected = await request(
      '/api/schemas',
      post({ path: '/etc/passwd' }, authorized),
    )
    expect(rejected.status).toBe(422)
    expect(await rejected.json()).toStrictEqual({
      error: '/etc/passwd is not a .dbml file',
    })
    expect(
      (await request('/api/schemas', post({ path: 42 }, authorized))).status,
    ).toBe(400)
  })

  test('the update route runs the same update and unknown schemas are 404', async () => {
    const { request, review } = createHandler()

    const response = await request(
      `/api/schemas/${entry.id}/update`,
      post({ relayout: false }, authorized),
    )
    expect(response.status).toBe(200)
    expect(
      ((await response.json()) as { outcome: unknown }).outcome,
    ).toStrictEqual({ kind: 'unchanged' })
    expect(
      (await request('/api/schemas/nope/update', post({}, authorized))).status,
    ).toBe(404)
    expect((await getEntries(review.store))[0]?.outcome).toStrictEqual({
      kind: 'unchanged',
    })
  })

  test('a foreign Host is refused on every route, a foreign Origin on POST', async () => {
    const { request, review } = createHandler()

    expect((await request('/', { host: `evil.example:${port}` })).status).toBe(
      403,
    )
    expect(
      (await request('/api/health', { host: `127.0.0.1:${port + 1}` })).status,
    ).toBe(403)
    expect(
      (
        await request(
          '/api/schemas',
          post(
            { path: shopPath },
            { ...authorized, origin: 'http://evil.example' },
          ),
        )
      ).status,
    ).toBe(403)
    expect(await getEntries(review.store)).toStrictEqual([entry])
    expect(
      (await request('/', { host: `127.0.0.1:${port}`, headers: session }))
        .status,
    ).toBe(200)
  })

  test('pages and the event stream with a session', async () => {
    const { request, review } = createHandler()

    const home = await request('/', { headers: session })
    expect(home.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(home.headers.get('content-security-policy')).toBe(
      "frame-ancestors 'none'",
    )
    expect(await home.text()).toContain(`href="/s/${entry.id}"`)
    expect(
      await (await request(`/s/${entry.id}`, { headers: session })).text(),
    ).toContain('id="review-banner"')
    expect((await request('/s/nope', { headers: session })).status).toBe(404)
    expect((await request('/events/nope', { headers: session })).status).toBe(
      404,
    )
    const events = await request(`/events/${entry.id}`, { headers: session })
    expect(events.headers.get('content-type')).toBe(
      'text/event-stream; charset=utf-8',
    )
    await events.body?.cancel()
    expect(review.watched).toStrictEqual([{ id: entry.id, path: shopPath }])
  })

  test('the event stream starts with the current page state, so a tab that missed an update reloads', async () => {
    const { request, review } = createHandler()
    const page = await (
      await request(`/s/${entry.id}`, { headers: session })
    ).text()
    const pageVersion = /data-version="([^"]+)"/.exec(page)?.[1]
    expect(pageVersion).toBe(getPageVersion(undefined))

    await request(`/api/schemas/${entry.id}/update`, post({}, authorized))
    const events = await request(`/events/${entry.id}`, { headers: session })
    if (events.body === null) throw new Error('No event stream')
    const reader = events.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    while (!/event: state\ndata: .*\n\n/.test(text)) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value)
    }
    await reader.cancel()

    const data = /event: state\ndata: (.*)\n\n/.exec(text)?.[1] ?? ''
    expect(JSON.parse(data)).toStrictEqual({
      version: getPageVersion(await review.store.readDiagram(entry.id)),
    })
    expect(JSON.parse(data)).not.toMatchObject({ version: pageVersion })
  })

  test('a tab that closes before its first state does not unsubscribe the tab that opens next', async () => {
    const hub = createReviewEventHub()
    const { request, review } = createHandler({ subscribe: hub.subscribe })
    const lock = Promise.withResolvers<undefined>()
    const held = review.queue.run(`schema:${entry.id}`, () => lock.promise)

    const first = await request(`/events/${entry.id}`, { headers: session })
    if (first.body === null) throw new Error('No event stream')
    await first.body.cancel()
    const second = await request(`/events/${entry.id}`, { headers: session })
    if (second.body === null) throw new Error('No event stream')
    const events = collectStateEvents(second.body)
    lock.resolve(undefined)
    await held
    await review.queue.run(`schema:${entry.id}`, () =>
      Promise.resolve(undefined),
    )
    expect(await events.count()).toBe(1)

    await publishSchemaState({ ...review, events: hub }, entry.id)
    expect(await events.count()).toBe(2)
    await events.stop()
  })

  test('pages and the event stream need the session cookie', async () => {
    const { request } = createHandler()

    for (const path of ['/', `/s/${entry.id}`]) {
      const response = await request(path)
      expect(response.status).toBe(401)
      expect(await response.text()).toContain('dbml-viewer open')
    }
    expect((await request(`/events/${entry.id}`)).status).toBe(401)
    expect(
      (
        await request(`/s/${entry.id}`, {
          headers: { cookie: `dbml-viewer-session-${port}=wrong` },
        })
      ).status,
    ).toBe(401)
    expect(
      (
        await request(`/s/${entry.id}`, {
          headers: {
            cookie: `dbml-viewer-session-${port + 1}=${getSessionValue(secrets.secret)}`,
          },
        })
      ).status,
    ).toBe(401)
  })

  test('the login key sets the session cookie and redirects to the clean URL', async () => {
    const { request } = createHandler()

    const response = await request(
      `/s/${entry.id}?key=${getLoginKey(secrets.secret)}`,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('set-cookie')).toBe(
      `${session.cookie}; HttpOnly; SameSite=Strict; Path=/`,
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toContain(
      `<meta http-equiv="refresh" content="0; url=/s/${entry.id}">`,
    )
    const wrong = await request(`/s/${entry.id}?key=wrong`)
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('set-cookie')).toBeNull()
    expect((await request(`/?key=${getLoginKey('other')}`)).status).toBe(401)
  })

  test('the page buttons post with the cookie and the page origin, never with a foreign one', async () => {
    const { request, review, shutdowns } = createHandler()
    const update = `/api/schemas/${entry.id}/update`

    expect((await request(update, post({}, pageOrigin))).status).toBe(200)
    expect(
      (await request(update, post({}, { ...session, origin: 'null' }))).status,
    ).toBe(403)
    expect(
      (
        await request(
          update,
          post({}, { ...session, origin: 'http://evil.example' }),
        )
      ).status,
    ).toBe(403)
    expect((await request(update, post({}, session))).status).toBe(401)
    expect(
      (await request('/api/schemas', post({ path: shopPath }, pageOrigin)))
        .status,
    ).toBe(401)
    expect((await request('/api/shutdown', post({}, pageOrigin))).status).toBe(
      401,
    )
    expect(review.published).toHaveLength(1)
    expect(shutdowns).toStrictEqual([])
  })

  test('health proves the secret only for a nonce', async () => {
    const { request } = createHandler()
    const nonce = 'nonce-of-the-test-client-0123'

    expect(await (await request('/api/health')).json()).toStrictEqual(health)
    expect(
      await (await request(`/api/health?nonce=${nonce}`)).json(),
    ).toStrictEqual({
      ...health,
      proof: getHealthProof({ secret: secrets.secret, nonce }),
    })
    expect(
      await (await request('/api/health?nonce=short')).json(),
    ).toStrictEqual(health)
  })

  test('client assets are public and unknown ones are 404', async () => {
    const { request } = createHandler()

    const script = await request('/assets/schema-page.js')
    expect(script.status).toBe(200)
    expect(script.headers.get('content-type')).toBe('text/javascript')
    expect(await script.text()).toBe('console.log(1)')
    expect((await request('/assets/nope.js')).status).toBe(404)
    expect(
      (await request('/assets/schema-page.js', { host: 'evil.example' }))
        .status,
    ).toBe(403)
  })

  test('shutdown is authenticated and scheduled after the response', async () => {
    const { request, shutdowns } = createHandler()

    expect((await request('/api/shutdown', post({}, authorized))).status).toBe(
      200,
    )
    await Bun.sleep(5)
    expect(shutdowns).toStrictEqual(['shutdown'])
  })
})
