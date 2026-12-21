import { afterAll, describe, expect, test } from 'bun:test'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { z } from 'zod'

import { parseSavedLayout } from '#src/features/layout/index'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'review-server-')))
const serverEntry = join(import.meta.dir, '..', 'src', 'server', 'main.ts')
const cliEntry = join(import.meta.dir, '..', 'src', 'cli', 'main.ts')
const fixture = join(import.meta.dir, '..', 'fixtures', 'public', 'sakila.dbml')
const cleanups: (() => Promise<void>)[] = []

afterAll(async () => {
  for (const cleanup of cleanups.toReversed())
    await cleanup().catch((error: unknown) => {
      console.error(error)
    })
  rmSync(root, { recursive: true, force: true })
})

const responseSchema = z.object({
  id: z.string(),
  url: z.string(),
  layoutPath: z.string(),
  outcome: z.object({ kind: z.string() }).loose(),
})

function makeEnv(name: string) {
  const dir = join(root, name)
  mkdirSync(join(dir, 'schemas'), { recursive: true })
  const schemaPath = join(dir, 'schemas', 'sakila.dbml')
  copyFileSync(fixture, schemaPath)
  return {
    schemaPath,
    stateDir: join(dir, 'state', 'dbml-viewer'),
    env: {
      ...process.env,
      XDG_STATE_HOME: join(dir, 'state'),
      XDG_CACHE_HOME: join(dir, 'cache'),
    },
  }
}

function readToken(stateDir: string, port: number) {
  return z
    .object({ token: z.string() })
    .parse(
      JSON.parse(readFileSync(join(stateDir, `server-${port}.json`), 'utf8')),
    ).token
}

async function logIn(url: string) {
  const loopback = new URL(url)
  loopback.hostname = '127.0.0.1'
  const response = await fetch(loopback, { redirect: 'manual' })
  expect(response.status).toBe(200)
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  if (cookie === undefined) throw new Error('No session cookie')
  return { cookie }
}

async function readPort(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`The server exited before listening: ${text}`)
    text += decoder.decode(value)
    const port = /listening on http:\/\/localhost:(?<port>\d+)/.exec(text)
      ?.groups?.['port']
    if (port !== undefined) {
      reader.releaseLock()
      return Number(port)
    }
  }
}

function createEventReader(response: Response) {
  const body = response.body
  if (body === null) throw new Error('No event stream')
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  return {
    waitFor: async (event: string, timeoutMs: number) => {
      const deadline = Date.now() + timeoutMs
      while (!text.includes(`event: ${event}\n`)) {
        const remaining = deadline - Date.now()
        if (remaining <= 0)
          throw new Error(`No ${event} event within ${timeoutMs} ms`)
        const chunk = await Promise.race([
          reader.read(),
          Bun.sleep(remaining).then(() => undefined),
        ])
        if (chunk?.done === true) throw new Error('The event stream ended')
        if (chunk?.value !== undefined) text += decoder.decode(chunk.value)
      }
      text = text.slice(text.indexOf(`event: ${event}\n`) + event.length + 8)
    },
    cancel: () => reader.cancel(),
  }
}

async function isListening(port: number) {
  return fetch(`http://127.0.0.1:${port}/api/health`)
    .then(() => true)
    .catch(() => false)
}

describe('review server', () => {
  test('registers a schema, pushes file changes and delivers the update over the same layout file', async () => {
    const { schemaPath, stateDir, env } = makeEnv('server')
    const child = Bun.spawn(
      [
        process.execPath,
        serverEntry,
        '--port',
        '0',
        '--state-dir',
        stateDir,
        '--cache-dir',
        join(root, 'server', 'cache', 'dbml-viewer'),
      ],
      {
        env: { ...env, XDG_STATE_HOME: join(root, 'server', 'elsewhere') },
        stdout: 'pipe',
        stderr: 'inherit',
      },
    )
    cleanups.push(async () => {
      child.kill()
      await child.exited
    })
    const port = await readPort(child.stdout)
    const base = `http://127.0.0.1:${port}`
    const headers = {
      authorization: `Bearer ${readToken(stateDir, port)}`,
      'content-type': 'application/json',
    }

    const registered = responseSchema.parse(
      await (
        await fetch(`${base}/api/schemas`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ path: schemaPath }),
        })
      ).json(),
    )
    expect(registered.outcome.kind).toBe('laid-out')
    expect(registered.url).toStartWith(
      `http://localhost:${port}/s/${registered.id}?key=`,
    )
    expect(existsSync(registered.layoutPath)).toBe(true)
    expect((await fetch(`${base}/s/${registered.id}`)).status).toBe(401)
    expect((await fetch(`${base}/events/${registered.id}`)).status).toBe(401)
    const session = await logIn(registered.url)
    const page = await fetch(`${base}/s/${registered.id}`, { headers: session })
    expect(page.status).toBe(200)
    const pageText = await page.text()
    expect(pageText).toContain('<svg')
    expect(pageText).not.toContain(readToken(stateDir, port))
    const script = await fetch(`${base}/assets/schema-page.js`)
    expect(script.status).toBe(200)
    expect(script.headers.get('content-type')).toStartWith('text/javascript')
    expect(await script.text()).toContain('EventSource')
    const before = parseSavedLayout(readFileSync(registered.layoutPath, 'utf8'))
    if (before.kind !== 'found') throw new Error('No layout file')

    const events = createEventReader(
      await fetch(`${base}/events/${registered.id}`, { headers: session }),
    )
    appendFileSync(
      schemaPath,
      '\nTable review_note {\n  id int [pk]\n  film_id int [ref: > film.film_id]\n}\n',
    )
    await events.waitFor('changed', 10_000)
    expect(
      await (await fetch(`${base}/`, { headers: session })).text(),
    ).toContain('файл изменился')

    const updated = responseSchema.parse(
      await (
        await fetch(`${base}/api/schemas/${registered.id}/update`, {
          method: 'POST',
          headers: {
            ...session,
            origin: `http://127.0.0.1:${port}`,
            'content-type': 'application/json',
          },
          body: '{}',
        })
      ).json(),
    )
    expect(updated.outcome.kind).toBe('patched')
    await events.waitFor('updated', 5000)
    await events.cancel()
    const after = parseSavedLayout(readFileSync(registered.layoutPath, 'utf8'))
    if (after.kind !== 'found') throw new Error('No layout file')
    for (const [name, table] of before.layout.tables) {
      expect(after.layout.tables.get(name)?.x).toBe(table.x)
      expect(after.layout.tables.get(name)?.y).toBe(table.y)
    }
    expect(after.layout.tables.has('review_note')).toBe(true)
    expect(
      await (await fetch(`${base}/`, { headers: session })).text(),
    ).toContain('актуальна')

    expect(
      (await fetch(`${base}/api/shutdown`, { method: 'POST', headers })).status,
    ).toBe(200)
    expect(
      await Promise.race([
        child.exited,
        Bun.sleep(10_000).then(() => 'timeout'),
      ]),
    ).toBe(0)
    expect(await isListening(port)).toBe(false)
  }, 90_000)

  test('open starts the server in the background, the next open reuses it and server stop stops it', async () => {
    const { schemaPath, stateDir, env } = makeEnv('cli')
    const probe = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => new Response(),
    })
    const port = probe.port ?? 0
    await probe.stop(true)
    cleanups.push(async () => {
      if (!existsSync(join(stateDir, `server-${port}.json`))) return
      await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
        method: 'POST',
        headers: { authorization: `Bearer ${readToken(stateDir, port)}` },
      }).catch(() => undefined)
    })
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(join(stateDir, `server-${port}.json`), '{"token": "')
    const runCli = async (...args: string[]) => {
      const child = Bun.spawn(
        [process.execPath, cliEntry, ...args, '--port', String(port)],
        {
          env,
          stdout: 'pipe',
          stderr: 'pipe',
        },
      )
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      return { stdout, stderr, exitCode }
    }

    const first = await runCli('open', schemaPath)
    expect(first.stderr).toBe('')
    expect(first.exitCode).toBe(0)
    expect(first.stdout).toContain('server: "started"')
    const url = /url: "(?<url>[^"]+)"/.exec(first.stdout)?.groups?.['url']
    expect(url).toMatch(
      new RegExp(
        String.raw`^http://localhost:${port}/s/sakila-[0-9a-f]{8}\?key=`,
      ),
    )
    const session = await logIn(url ?? '')
    const page = await fetch(
      `http://127.0.0.1:${port}${new URL(url ?? '').pathname}`,
      { headers: session },
    )
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('<svg')
    const health = z
      .object({ pid: z.number() })
      .parse(await (await fetch(`http://127.0.0.1:${port}/api/health`)).json())

    const second = await runCli('open', schemaPath)
    expect(second.exitCode).toBe(0)
    expect(second.stdout).toContain('outcome: "unchanged"')
    expect(second.stdout).toContain('server: "running"')
    expect((await runCli('server', 'status')).stdout).toContain(
      `pid: ${health.pid}`,
    )

    const stopped = await runCli('server', 'stop')
    expect(stopped.exitCode).toBe(0)
    expect(stopped.stdout).toContain('server: "stopped"')
    expect(await isListening(port)).toBe(false)
    expect(existsSync(join(stateDir, `server-${port}.json`))).toBe(false)
    const log = readFileSync(join(stateDir, 'server.log'), 'utf8')
    expect(log).toContain(`(state in ${stateDir}, pid`)
    expect(log).toContain('dbml-viewer is stopping')

    const other = makeEnv('cli-other')
    const stranger = Bun.spawn(
      [process.execPath, serverEntry, '--port', String(port)],
      { env: other.env, stdout: 'pipe', stderr: 'inherit' },
    )
    cleanups.push(async () => {
      stranger.kill()
      await stranger.exited
    })
    await readPort(stranger.stdout)
    const status = await runCli('server', 'status')
    expect(status.exitCode).toBe(1)
    expect(status.stderr).toContain(`pid ${stranger.pid}`)
    const refused = await runCli('open', schemaPath)
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toContain(`kill ${stranger.pid}`)
    expect((await runCli('server', 'stop')).exitCode).toBe(1)
    expect(await isListening(port)).toBe(true)
  }, 90_000)
})
