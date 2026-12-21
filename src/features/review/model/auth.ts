import { createHmac, timingSafeEqual } from 'node:crypto'

export const loginKeyParameter = 'key'
export const nonceParameter = 'nonce'

export function getSessionCookieName(port: number) {
  return `dbml-viewer-session-${port}`
}

export function getLoginKey(secret: string) {
  return sign({ secret, purpose: 'login' })
}

export function getSessionValue(secret: string) {
  return sign({ secret, purpose: 'session' })
}

interface GetHealthProofInput {
  secret: string
  nonce: string
}

export function getHealthProof({ secret, nonce }: GetHealthProofInput) {
  return sign({ secret, purpose: `health:${nonce}` })
}

interface IsSameSecretInput {
  given: string | undefined
  expected: string
}

export function isSameSecret({ given, expected }: IsSameSecretInput) {
  if (given === undefined) return false
  const givenBytes = Buffer.from(given)
  const expectedBytes = Buffer.from(expected)
  return givenBytes.length === expectedBytes.length
    ? timingSafeEqual(givenBytes, expectedBytes)
    : false
}

interface GetLoginUrlInput {
  port: number
  path: string
  secret: string
}

export function getLoginUrl({ port, path, secret }: GetLoginUrlInput) {
  const url = new URL(path, `http://localhost:${port}`)
  url.searchParams.set(loginKeyParameter, getLoginKey(secret))
  return url.href
}

interface SignInput {
  secret: string
  purpose: string
}

function sign({ secret, purpose }: SignInput) {
  return createHmac('sha256', secret).update(purpose).digest('base64url')
}
