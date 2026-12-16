#!/usr/bin/env node
// A local stand-in for the relay's account API, for tests and the test bench. It serves
// the endpoints relay.js uses with one fixed test account and no real address or key.
// `--legacy` makes token creation return the key in the create answer, as older
// builds do; without it the key comes from the separate key endpoint.
//
//   node dev/mock-relay.mjs <port> [--legacy]
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

export const MOCK_USER = Object.freeze({ username: 'smoke-user', password: 'smoke-pass' })
export const MOCK_MODELS = Object.freeze(['relay-model-1', 'relay-model-2'])
export const MOCK_TOKEN_NAME = 'Anbot'
const QUOTA = 750_000
const USED_QUOTA = 250_000
const COOKIE = 'anbot_relay_refresh'

const json = (response, status, body, headers = {}) => {
  const text = JSON.stringify(body)
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers })
  response.end(text)
}
const fail = (response, status, message) => json(response, status, { success: false, message })

function readBody(request) {
  return new Promise((resolve) => {
    let text = ''
    request.on('data', (chunk) => { text += chunk })
    request.on('end', () => {
      try { resolve(JSON.parse(text || '{}')) } catch { resolve({}) }
    })
    request.on('error', () => resolve({}))
  })
}

function cookieOf(request) {
  const header = request.headers.cookie ?? ''
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === COOKIE) return rest.join('=')
  }
  return undefined
}

function bearerOf(request) {
  const header = request.headers.authorization ?? ''
  return header.startsWith('Bearer ') ? header.slice(7) : undefined
}

export function createMockRelay({ legacyCreate = false } = {}) {
  const accessTokens = new Map()
  const refreshTokens = new Map()
  const tokens = new Map()
  const calls = []
  let nextToken = 1
  let quota = QUOTA
  let usedQuota = USED_QUOTA

  const issue = (now = Date.now()) => {
    const access = `mock-access-${randomUUID()}`
    const refresh = `mock-refresh-${randomUUID()}`
    accessTokens.set(access, { until: now + 15 * 60_000 })
    refreshTokens.set(refresh, { until: now + 30 * 24 * 60 * 60_000 })
    return { access, refresh }
  }
  const accessValid = (request) => {
    const token = bearerOf(request)
    const entry = token === undefined ? undefined : accessTokens.get(token)
    return entry !== undefined && entry.until > Date.now()
  }
  const refreshValid = (request) => {
    const token = cookieOf(request)
    const entry = token === undefined ? undefined : refreshTokens.get(token)
    return entry !== undefined && entry.until > Date.now()
  }
  const keyOfRequest = (request) => {
    const key = bearerOf(request)
    if (key === undefined) return undefined
    for (const token of tokens.values()) if (token.key === key) return token
    return undefined
  }
  const user = () => ({ id: 1, username: MOCK_USER.username, display_name: 'Smoke User', role: 1, status: 1, quota, used_quota: usedQuota, group: 'default' })

  async function handle(request, response) {
    const url = new URL(request.url, 'http://127.0.0.1')
    const path = url.pathname
    calls.push({ method: request.method, path })
    if (request.method === 'POST' && path === '/api/user/login') {
      const body = await readBody(request)
      if (body.username !== MOCK_USER.username || body.password !== MOCK_USER.password) return fail(response, 401, 'The account or password is wrong')
      const session = issue()
      const cookie = `${COOKIE}=${session.refresh}; HttpOnly; Path=/; Max-Age=2592000`
      return json(response, 200, { success: true, data: { ...user(), access_token: session.access } }, { 'set-cookie': cookie })
    }
    if (request.method === 'POST' && path === '/api/user/auth/refresh') {
      if (!refreshValid(request)) return fail(response, 401, 'The sign-in expired')
      const session = issue()
      const cookie = `${COOKIE}=${session.refresh}; HttpOnly; Path=/; Max-Age=2592000`
      return json(response, 200, { success: true, data: { access_token: session.access } }, { 'set-cookie': cookie })
    }
    if (request.method === 'GET' && path === '/api/user/self') {
      if (!accessValid(request)) return fail(response, 401, 'Sign in first')
      return json(response, 200, { success: true, data: user() })
    }
    if (request.method === 'GET' && path === '/api/token/') {
      if (!accessValid(request)) return fail(response, 401, 'Sign in first')
      return json(response, 200, { success: true, data: [...tokens.values()].map(token => ({ id: token.id, name: token.name, key: 'sk-mock-hidden' })) })
    }
    if (request.method === 'POST' && path === '/api/token/') {
      if (!accessValid(request)) return fail(response, 401, 'Sign in first')
      const body = await readBody(request)
      const name = typeof body.name === 'string' && body.name.trim() !== '' ? body.name.trim() : 'token'
      const token = { id: nextToken++, name, key: `sk-mock-${randomUUID().replace(/-/g, '').slice(0, 32)}` }
      tokens.set(String(token.id), token)
      return json(response, 200, { success: true, data: legacyCreate ? { ...token } : { id: token.id, name: token.name } })
    }
    const keyMatch = path.match(/^\/api\/token\/(\d+)\/key$/)
    if (request.method === 'POST' && keyMatch !== null) {
      if (!accessValid(request)) return fail(response, 401, 'Sign in first')
      const token = tokens.get(keyMatch[1])
      if (token === undefined) return fail(response, 404, 'No such token')
      return json(response, 200, { success: true, data: { key: token.key } })
    }
    const tokenMatch = path.match(/^\/api\/token\/(\d+)$/)
    if (request.method === 'DELETE' && tokenMatch !== null) {
      if (!accessValid(request)) return fail(response, 401, 'Sign in first')
      if (!tokens.delete(tokenMatch[1])) return fail(response, 404, 'No such token')
      return json(response, 200, { success: true, data: true })
    }
    if (request.method === 'GET' && path === '/v1/models') {
      if (keyOfRequest(request) === undefined) return fail(response, 401, 'A valid token is needed')
      return json(response, 200, { object: 'list', data: MOCK_MODELS.map(id => ({ id, object: 'model', owned_by: 'mock-relay' })) })
    }
    if (request.method === 'GET' && path === '/api/usage/token/') {
      const token = keyOfRequest(request)
      if (token === undefined) return fail(response, 401, 'A valid token is needed')
      return json(response, 200, { success: true, data: { total_granted: QUOTA, total_used: USED_QUOTA, total_available: quota, user_quota: quota } })
    }
    return fail(response, 404, 'No such endpoint')
  }

  const server = createServer((request, response) => { void handle(request, response) })
  return {
    server,
    calls,
    get tokens() { return [...tokens.values()].map(token => ({ id: token.id, name: token.name })) },
    keyOf: id => tokens.get(String(id))?.key,
    expireAccessTokens: () => accessTokens.clear(),
    expireRefreshTokens: () => refreshTokens.clear(),
    setUserQuota: (remaining, used) => { quota = remaining; usedQuota = used },
    close: () => new Promise((resolve, reject) => server.close(error => (error === undefined ? resolve() : reject(error)))),
  }
}

export async function startMockRelay({ port = 0, legacyCreate = false } = {}) {
  const relay = createMockRelay({ legacyCreate })
  await new Promise((resolve, reject) => {
    relay.server.once('error', reject)
    relay.server.listen(port, '127.0.0.1', resolve)
  })
  const address = relay.server.address()
  relay.url = `http://127.0.0.1:${address.port}`
  return relay
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('mock-relay.mjs')) {
  const port = Number(process.argv[2] ?? 8870)
  const legacyCreate = process.argv.includes('--legacy')
  const relay = await startMockRelay({ port, legacyCreate })
  console.log(`mock relay listening on ${relay.url}${legacyCreate ? ' (legacy token answers)' : ''}`)
  const stop = () => void relay.close().finally(() => process.exit(0))
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
