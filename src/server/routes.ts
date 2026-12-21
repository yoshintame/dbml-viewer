import { match, P } from 'ts-pattern'
import type { z } from 'zod'

import {
  getHealthProof,
  getHomePage,
  getLoginKey,
  getLoginUrl,
  getSchemaPage,
  getSchemaPagePath,
  getSessionCookieName,
  getSessionValue,
  type Health,
  isSameSecret,
  loginKeyParameter,
  nonceParameter,
  registerRequestSchema,
  registerSchema,
  renderLoginRedirectPage,
  renderLoginRequiredPage,
  type ReviewDeps,
  routeSegments,
  type SchemaPageState,
  sendSchemaState,
  type ServerSecrets,
  updateRequestSchema,
  type UpdateResponse,
  type UpdateResult,
  updateSchema,
  watchSchemaEvents,
} from '#src/features/review/index'

import type { ClientAsset } from './assets'
import { createEventStream } from './sse'

export interface ServerDeps {
  review: ReviewDeps
  subscribe: (
    id: string,
    listener: (state: SchemaPageState) => void,
  ) => () => void
  shutdown: () => void
  assets: Map<string, ClientAsset>
  secrets: ServerSecrets
  health: Omit<Health, 'proof'>
  getPort: () => number
  heartbeatMs: number
}

interface HandleRequestInput {
  request: Request
  keepOpen: () => void
}

const noncePattern = /^[\w-]{16,128}$/

export function createRequestHandler({
  review,
  subscribe,
  shutdown,
  assets,
  secrets,
  health,
  getPort,
  heartbeatMs,
}: ServerDeps) {
  const loginKey = getLoginKey(secrets.secret)
  const sessionValue = getSessionValue(secrets.secret)

  return async ({ request, keepOpen }: HandleRequestInput) => {
    const port = getPort()
    const refusal = getRefusal({ request, port })
    if (refusal !== undefined) return refusal

    const url = new URL(request.url)
    const cookieName = getSessionCookieName(port)
    const access = getAccess({
      request,
      url,
      cookieName,
      token: secrets.token,
      loginKey,
      sessionValue,
    })
    const page = (render: () => Promise<Response>) =>
      match(access)
        .returnType<Promise<Response> | Response>()
        .with({ login: Login.Valid }, () =>
          login({ path: url.pathname, cookieName, sessionValue }),
        )
        .with({ login: Login.Invalid }, () => loginRequired())
        .with({ hasSession: true }, render)
        .otherwise(() => loginRequired())

    return match({
      method: request.method,
      segments: getPathSegments(url.pathname),
    })
      .returnType<Promise<Response> | Response>()
      .with({ method: 'GET', segments: [] }, () =>
        page(async () => html(await getHomePage(review))),
      )
      .with(
        { method: 'GET', segments: [routeSegments.schemaPage, P.string] },
        ({ segments: [, id] }) =>
          page(async () =>
            match(await getSchemaPage(review, id))
              .with({ kind: 'page' }, ({ html: body }) => html(body))
              .with({ kind: 'unknown-schema' }, () => notFound())
              .exhaustive(),
          ),
      )
      .with(
        { method: 'GET', segments: [routeSegments.events, P.string] },
        ({ segments: [, id] }) =>
          withAccess(access.hasSession, async () =>
            match(await watchSchemaEvents(review, id))
              .with({ kind: 'unknown-schema' }, () => notFound())
              .with({ kind: 'watched' }, () => {
                keepOpen()
                return createEventStream({
                  subscribe: (listener, isOpen) => {
                    const unsubscribe = subscribe(id, listener)
                    sendSchemaState(review, {
                      id,
                      send: listener,
                      isWanted: isOpen,
                    }).catch((error: unknown) => {
                      review.log(String(error))
                    })
                    return unsubscribe
                  },
                  heartbeatMs,
                  signal: request.signal,
                })
              })
              .exhaustive(),
          ),
      )
      .with(
        { method: 'GET', segments: [routeSegments.assets, P.string] },
        ({ segments: [, name] }) => asset(assets.get(name)),
      )
      .with(
        { method: 'GET', segments: [routeSegments.api, routeSegments.health] },
        () => json(getHealth({ url, health, secret: secrets.secret })),
      )
      .with(
        {
          method: 'POST',
          segments: [routeSegments.api, routeSegments.schemas],
        },
        () =>
          withAccess(access.hasToken, async () => {
            const body = await readBody(request, registerRequestSchema)
            if (body.kind === 'invalid') return body.response
            keepOpen()
            return match(await registerSchema(review, body.value))
              .with({ kind: 'rejected' }, ({ reason }) => error(422, reason))
              .with({ kind: 'updated' }, (result) =>
                json(
                  toUpdateResponse({ result, port, secret: secrets.secret }),
                ),
              )
              .exhaustive()
          }),
      )
      .with(
        {
          method: 'POST',
          segments: [
            routeSegments.api,
            routeSegments.schemas,
            P.string,
            routeSegments.update,
          ],
        },
        ({ segments: [, , id] }) =>
          withAccess(access.hasToken || access.isPageRequest, async () => {
            const body = await readBody(request, updateRequestSchema)
            if (body.kind === 'invalid') return body.response
            keepOpen()
            return match(
              await updateSchema(review, { id, relayout: body.value.relayout }),
            )
              .with({ kind: 'unknown-schema' }, () => notFound())
              .with({ kind: 'updated' }, (result) =>
                json(
                  toUpdateResponse({ result, port, secret: secrets.secret }),
                ),
              )
              .exhaustive()
          }),
      )
      .with(
        {
          method: 'POST',
          segments: [routeSegments.api, routeSegments.shutdown],
        },
        () =>
          withAccess(access.hasToken, () => {
            setTimeout(shutdown, 0)
            return json({ stopping: true })
          }),
      )
      .otherwise(() => notFound())
  }
}

enum Login {
  None = 'none',
  Valid = 'valid',
  Invalid = 'invalid',
}

interface Access {
  login: Login
  hasSession: boolean
  hasToken: boolean
  isPageRequest: boolean
}

interface GetAccessInput {
  request: Request
  url: URL
  cookieName: string
  token: string
  loginKey: string
  sessionValue: string
}

function getAccess({
  request,
  url,
  cookieName,
  token,
  loginKey,
  sessionValue,
}: GetAccessInput): Access {
  const key = url.searchParams.get(loginKeyParameter)
  const hasSession = isSameSecret({
    given: getCookie({ request, name: cookieName }),
    expected: sessionValue,
  })
  return {
    login: match(key)
      .with(null, () => Login.None)
      .otherwise((given) =>
        isSameSecret({ given, expected: loginKey })
          ? Login.Valid
          : Login.Invalid,
      ),
    hasSession,
    hasToken: isSameSecret({ given: getBearerToken(request), expected: token }),
    isPageRequest: hasSession ? request.headers.has('origin') : false,
  }
}

function withAccess(
  isAllowed: boolean,
  respond: () => Promise<Response> | Response,
) {
  return isAllowed ? respond() : error(401, 'Not authorized')
}

function getBearerToken(request: Request) {
  return /^Bearer (?<token>\S+)$/.exec(
    request.headers.get('authorization') ?? '',
  )?.groups?.['token']
}

interface GetCookieInput {
  request: Request
  name: string
}

function getCookie({ request, name }: GetCookieInput) {
  return (request.headers.get('cookie') ?? '')
    .split(';')
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

interface LoginInput {
  path: string
  cookieName: string
  sessionValue: string
}

function login({ path, cookieName, sessionValue }: LoginInput) {
  return new Response(renderLoginRedirectPage(path), {
    headers: {
      ...pageHeaders,
      'content-type': 'text/html; charset=utf-8',
      'set-cookie': `${cookieName}=${sessionValue}; HttpOnly; SameSite=Strict; Path=/`,
    },
  })
}

function loginRequired() {
  return html(renderLoginRequiredPage(), 401)
}

interface GetHealthInput {
  url: URL
  health: Omit<Health, 'proof'>
  secret: string
}

function getHealth({ url, health, secret }: GetHealthInput): Health {
  const nonce = url.searchParams.get(nonceParameter)
  return nonce !== null && noncePattern.test(nonce)
    ? { ...health, proof: getHealthProof({ secret, nonce }) }
    : health
}

interface GetRefusalInput {
  request: Request
  port: number
}

function getRefusal({ request, port }: GetRefusalInput) {
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`]
  const host = request.headers.get('host') ?? ''
  const origin = request.headers.get('origin')
  return match({
    isAllowedHost: allowedHosts.includes(host.toLowerCase()),
    isForeignOrigin:
      request.method === 'GET' || origin === null
        ? false
        : !allowedHosts.some(
            (allowed) => origin.toLowerCase() === `http://${allowed}`,
          ),
  })
    .with({ isAllowedHost: false }, () =>
      error(403, `Host ${host} is not allowed`),
    )
    .with({ isForeignOrigin: true }, () =>
      error(403, 'Cross-origin requests are not allowed'),
    )
    .otherwise(() => undefined)
}

type BodyRead<Value> =
  | { kind: 'valid'; value: Value }
  | { kind: 'invalid'; response: Response }

async function readBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<BodyRead<z.infer<Schema>>> {
  const body: unknown = await request.json().catch(() => undefined)
  const parsed = schema.safeParse(body ?? {})
  return parsed.success
    ? { kind: 'valid', value: parsed.data }
    : { kind: 'invalid', response: error(400, parsed.error.message) }
}

interface ToUpdateResponseInput {
  result: Extract<UpdateResult, { kind: 'updated' }>
  port: number
  secret: string
}

function toUpdateResponse({
  result,
  port,
  secret,
}: ToUpdateResponseInput): UpdateResponse {
  return {
    id: result.entry.id,
    url: getLoginUrl({
      port,
      path: getSchemaPagePath(result.entry.id),
      secret,
    }),
    ...(result.layoutPath === undefined
      ? {}
      : { layoutPath: result.layoutPath }),
    outcome: result.outcome,
  }
}

function getPathSegments(pathname: string) {
  try {
    return pathname
      .split('/')
      .filter((segment) => segment.length > 0)
      .map((segment) => decodeURIComponent(segment))
  } catch {
    return ['']
  }
}

const pageHeaders = {
  'cache-control': 'no-store',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
}

function html(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: { ...pageHeaders, 'content-type': 'text/html; charset=utf-8' },
  })
}

function asset(found: ClientAsset | undefined) {
  return found === undefined
    ? notFound()
    : new Response(found.body, {
        headers: {
          'cache-control': 'no-cache',
          'content-type': found.contentType,
          'x-content-type-options': 'nosniff',
        },
      })
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: pageHeaders })
}

function error(status: number, message: string) {
  return json({ error: message }, status)
}

function notFound() {
  return error(404, 'Not found')
}
