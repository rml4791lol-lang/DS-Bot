// Anbot payment proxy client: the host side of the in-app WeChat pay flow. The only
// secret this side holds is the opaque `sess_…` session token the proxy issues; it
// goes to DSH's credential store under ANBOT_SESSION and never crosses back to the
// view, which only reports a connected bit. Model traffic and key handling stay on
// the proxy; this module only signs in, reads the account, and places/queries orders.

import { serviceOf } from './services.js'

export const SESSION_REF = 'ANBOT_SESSION'
export const API_KEY_REF = 'ANBOT_API_KEY'
export const PROVIDER_ID = 'anbot'
export const DEFAULT_PROXY_BASE = 'https://relay.an520.fun/anbot-pay'
const TIMEOUT_MS = 15_000

// Stable codes the channel carries in `error.details.code`; the failure code itself
// stays `bot/refused` so the channel's read-only/refusal mapping treats it as a
// user-facing refusal. Upstream diagnostics never cross into the message.
export const ERROR_CODES = ['LOGIN_FAILED', 'PROXY_UNREACHABLE', 'SESSION_EXPIRED', 'ORDER_EXPIRED', 'ORDER_ALREADY_PAID', 'CREDITS_EXHAUSTED']

const MESSAGES = {
  LOGIN_FAILED: 'The username or password was not accepted. Check them and try again.',
  PROXY_UNREACHABLE: 'The payment service could not be reached. Check your connection and try again.',
  SESSION_EXPIRED: 'Your session has expired or was revoked. Sign in again.',
  ORDER_EXPIRED: 'The order expired before payment arrived. Place a new order.',
  ORDER_ALREADY_PAID: 'This order was already paid.',
  CREDITS_EXHAUSTED: 'You have run out of credits or your plan has expired. Top up or renew.',
}

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
const unavailable = message => Object.assign(new Error(message), { code: 'bot/unavailable' })

function failure(code, message) {
  return Object.assign(new Error(message ?? MESSAGES[code]), {
    code: 'bot/refused',
    details: { code },
  })
}

// The proxy root: a saved setting wins, the shipped default otherwise. A malformed
// saved value falls back to the default rather than sending the token elsewhere.
export function proxyBaseOf(rt) {
  const raw = rt.state?.prefs?.anbot?.proxyBase
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      const url = new URL(raw.trim())
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.href.replace(/\/+$/, '')
    } catch { /* fall back to the default */ }
  }
  return DEFAULT_PROXY_BASE
}

const credentialsOf = rt => serviceOf(rt.ctx, 'credentials')

async function describeSession(creds) {
  if (creds === undefined) return { configured: false }
  const info = await creds.describe(SESSION_REF).catch(() => undefined)
  return { configured: info?.configured === true }
}

// Resolved only at call time, to attach the Bearer header; the value is never
// returned to the client view.
async function resolveSession(creds) {
  if (creds === undefined) return undefined
  const resolved = await creds.resolve(SESSION_REF).catch(() => undefined)
  return typeof resolved?.value === 'string' && resolved.value !== '' ? resolved.value : undefined
}

function mapError(status, body, { login = false } = {}) {
  const code = typeof body?.error?.code === 'string' ? body.error.code : ''
  if (login) {
    if (code === 'SESSION_UPSTREAM_EXPIRED' || code === 'SESSION_EXPIRED') return failure('SESSION_EXPIRED')
    if (status === 400 || status === 401 || status === 403) return failure('LOGIN_FAILED')
    return failure('PROXY_UNREACHABLE')
  }
  if (status === 401 || code === 'SESSION_UPSTREAM_EXPIRED' || code === 'SESSION_EXPIRED') {
    return failure('SESSION_EXPIRED')
  }
  // Quota exhaustion / permission denial is a terminal account state, not a network
  // fault: keep it out of the transient codes so the model call chain does not retry it.
  if (code === 'MODEL_UPSTREAM_DENIED' || status === 402) return failure('CREDITS_EXHAUSTED')
  if (code === 'ORDER_EXPIRED') return failure('ORDER_EXPIRED')
  if (code === 'ORDER_ALREADY_PAID') return failure('ORDER_ALREADY_PAID')
  return failure('PROXY_UNREACHABLE')
}

async function requestProxy(rt, { method, path, body, authed = true, login = false, token }) {
  const base = proxyBaseOf(rt)
  const headers = { accept: 'application/json' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (authed) {
    const sess = token ?? await resolveSession(credentialsOf(rt))
    if (sess === undefined) throw failure('SESSION_EXPIRED')
    headers.authorization = `Bearer ${sess}`
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  timer.unref?.()
  let response
  try {
    const init = { method, headers, signal: controller.signal, redirect: 'error' }
    if (method !== 'GET' && body !== undefined) init.body = JSON.stringify(body)
    response = await fetch(`${base}${path}`, init)
  } catch {
    clearTimeout(timer)
    throw failure('PROXY_UNREACHABLE')
  }
  clearTimeout(timer)
  const text = await response.text().catch(() => '')
  let parsed
  try { parsed = JSON.parse(text) } catch { parsed = undefined }
  if (!response.ok || parsed?.ok === false) throw mapError(response.status, parsed, { login })
  if (typeof parsed?.value === 'object' && parsed.value !== null) return parsed.value
  return parsed === undefined ? null : parsed
}

const asObject = value => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})

export function install(rt) {
  async function anbotStatus() {
    await rt.load?.()
    const base = proxyBaseOf(rt)
    const creds = credentialsOf(rt)
    const { configured } = await describeSession(creds)
    if (!configured) {
      const prefs = asObject(rt.state?.prefs?.anbot)
      return {
        connected: false,
        proxyBase: base,
        viewMode: prefs.viewMode === 'developer' ? 'developer' : 'user',
        hideCommercial: prefs.hideCommercial === true,
      }
    }
    let me
    try {
      me = await requestProxy(rt, { method: 'GET', path: '/v1/me' })
    } catch (error) {
      if (error?.details?.code === 'SESSION_EXPIRED') {
        await creds?.unset?.(SESSION_REF).catch(() => {})
        const prefs = asObject(rt.state?.prefs?.anbot)
        return {
          connected: false,
          proxyBase: base,
          viewMode: prefs.viewMode === 'developer' ? 'developer' : 'user',
          hideCommercial: prefs.hideCommercial === true,
        }
      }
      throw error
    }
    const account = asObject(me)
    const prefs = asObject(rt.state?.prefs?.anbot)
    return {
      connected: true,
      proxyBase: base,
      user: account.user,
      subscription: account.subscription,
      payment: account.payment,
      viewMode: prefs.viewMode === 'developer' ? 'developer' : 'user',
      hideCommercial: prefs.hideCommercial === true,
      role: account.user?.role === 100 ? 'developer' : 'user',
    }
  }

  async function anbotRegister(body) {
    const username = typeof body?.username === 'string' ? body.username.trim() : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    if (username.length < 3 || password.length < 8) throw invalid('Use at least 3 characters for the username and 8 for the password')
    return requestProxy(rt, { method: 'POST', path: '/v1/register', body: { username, password }, authed: false })
  }

  async function anbotSignIn(body) {
    const username = typeof body?.username === 'string' ? body.username.trim() : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    if (username === '' || password === '') throw invalid('Enter the username and password')
    const value = await requestProxy(rt, {
      method: 'POST', path: '/v1/session', body: { username, password }, authed: false, login: true,
    })
    const sess = typeof value?.session === 'string' ? value.session : ''
    if (sess === '') throw failure('LOGIN_FAILED')
    const creds = credentialsOf(rt)
    if (creds === undefined) throw unavailable('This DSH has no credential store.')
    await creds.set(SESSION_REF, sess)
    return { connected: true, user: value.user }
  }

  async function anbotSignOut() {
    const creds = credentialsOf(rt)
    // A best-effort remote sign-out; the local credential is cleared either way.
    try { await requestProxy(rt, { method: 'DELETE', path: '/v1/session' }) } catch { /* local clear wins */ }
    await creds?.unset?.(SESSION_REF).catch(() => {})
    return { connected: false }
  }

  async function anbotPlans() {
    const value = await requestProxy(rt, { method: 'GET', path: '/v1/plans' })
    const plans = Array.isArray(value?.plans) ? value.plans : []
    return { plans }
  }

  async function anbotOrder(body) {
    const planId = body?.planId
    if (!Number.isInteger(planId) || planId <= 0) throw invalid('Choose a plan')
    const method = body?.method === undefined || body?.method === 'wxpay' ? 'wxpay' : String(body.method)
    const value = await requestProxy(rt, {
      method: 'POST', path: '/v1/orders', body: { planId, method },
    })
    const order = asObject(value)
    return {
      orderId: typeof order.orderId === 'string' ? order.orderId : '',
      status: typeof order.status === 'string' ? order.status : 'pending',
      amount: order.amount,
      currency: typeof order.currency === 'string' ? order.currency : 'CNY',
      expiresAt: typeof order.expiresAt === 'string' ? order.expiresAt : undefined,
      mode: order.mode === 'page' ? 'page' : 'qr',
      ...(order.qr !== undefined ? { qr: order.qr } : {}),
      ...(order.page !== undefined ? { page: order.page } : {}),
    }
  }

  async function anbotOrderStatus(body) {
    const orderId = typeof body?.orderId === 'string' ? body.orderId : ''
    if (orderId === '') throw invalid('Choose an order')
    const value = await requestProxy(rt, { method: 'GET', path: `/v1/orders/${encodeURIComponent(orderId)}` })
    const order = asObject(value)
    return {
      orderId: typeof order.orderId === 'string' ? order.orderId : orderId,
      status: typeof order.status === 'string' ? order.status : 'pending',
      ...(order.subscription !== undefined ? { subscription: order.subscription } : {}),
    }
  }

  async function anbotOrderCancel(body) {
    const orderId = typeof body?.orderId === 'string' ? body.orderId : ''
    if (orderId === '') throw invalid('Choose an order')
    const value = await requestProxy(rt, { method: 'POST', path: `/v1/orders/${encodeURIComponent(orderId)}/cancel` })
    const order = asObject(value)
    return { orderId: typeof order.orderId === 'string' ? order.orderId : orderId, status: typeof order.status === 'string' ? order.status : 'cancelled' }
  }

  // Reuse the providers module's own route write: a custom OpenAI-compatible route
  // pointed at the proxy's /v1, with the session token stored under ANBOT_API_KEY.
  // No second provider mechanism is built here; if this DSH cannot write routes the
  // caller reports that instead of faking one.
  async function anbotConnectProvider() {
    if (typeof rt.addProvider !== 'function') throw unavailable('This DSH cannot set up model providers')
    const creds = credentialsOf(rt)
    const sess = await resolveSession(creds)
    if (sess === undefined) throw failure('SESSION_EXPIRED')
    const base = proxyBaseOf(rt)
    let list = []
    try {
      const models = await requestProxy(rt, { method: 'GET', path: '/v1/models' })
      const raw = Array.isArray(models) ? models : Array.isArray(models?.data) ? models.data : []
      list = raw.map(model => typeof model === 'string' ? { id: model } : {
        id: typeof model?.id === 'string' ? model.id : '',
        ...(typeof model?.name === 'string' && model.name !== '' ? { name: model.name } : {}),
      }).filter(model => model.id !== '')
    } catch { list = [] }
    if (list.length === 0) throw unavailable('The proxy listed no models; add the Anbot route manually under Models.')
    await rt.addProvider({
      provider: PROVIDER_ID,
      custom: true,
      name: 'Anbot',
      api: 'openai-completions',
      baseURL: `${base}/v1`,
      models: list,
      key: sess,
    })
    return { connected: true, provider: PROVIDER_ID }
  }

  Object.assign(rt, {
    anbotStatus, anbotRegister, anbotSignIn, anbotSignOut, anbotPlans,
    anbotOrder, anbotOrderStatus, anbotOrderCancel, anbotConnectProvider,
  })
}
