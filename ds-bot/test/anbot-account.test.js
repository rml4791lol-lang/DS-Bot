import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { install, SESSION_REF, PROVIDER_ID, DEFAULT_PROXY_BASE } from '../src/host/anbot-account.js'

const SESS = 'sess_testabc123456'

function setup({ keys = {}, prefs = {}, responder, addProvider } = {}) {
  const store = { ...keys }
  const writes = []
  const calls = []
  const creds = {
    describe: async ref => ({ configured: ref in store, writable: true }),
    resolve: async ref => (ref in store ? { value: store[ref] } : undefined),
    set: async (ref, value) => { writes.push(['set', ref]); store[ref] = value },
    unset: async ref => { writes.push(['unset', ref]); delete store[ref] },
  }
  const ctx = { get: name => (name === 'credentials' ? creds : undefined), on: () => () => {}, effect: fn => fn() }
  const rt = { ctx, state: { prefs }, teamTools: [], load: async () => {}, save: async () => {}, warn: () => {} }
  if (addProvider) rt.addProvider = addProvider
  install(rt)
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({
      url: String(url),
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : undefined,
    })
    return responder(String(url), init)
  }
  return { rt, store, writes, calls, restore: () => { globalThis.fetch = realFetch } }
}

const ok = value => new Response(JSON.stringify({ ok: true, value }), { status: 200, headers: { 'content-type': 'application/json' } })
const fail = (code, status = 400, message = 'upstream diagnostic detail') =>
  new Response(JSON.stringify({ ok: false, error: { code, message } }), { status, headers: { 'content-type': 'application/json' } })

const me = {
  user: { id: 7, username: 'alice', displayName: 'Alice', balance: 12.5, currency: 'CNY', group: 'member' },
  subscription: { active: [{ planId: 1, planTitle: 'Monthly', amountTotal: 30, amountUsed: 12, status: 'active', endTime: '2026-12-27T00:00:00Z', nextResetTime: '2026-12-27T00:00:00Z' }] },
  payment: { balance: 12.5, currency: 'CNY' },
}

test('sign-in stores the session token and returns only the account view', async t => {
  const env = setup({
    responder: url => url.endsWith('/v1/session')
      ? ok({ session: SESS, expiresAt: '2026-11-28T00:00:00Z', user: me.user })
      : fail('NOT_FOUND', 404),
  })
  t.after(env.restore)
  const result = await env.rt.anbotSignIn({ username: 'alice', password: 'secret-pw' })
  assert.equal(result.connected, true)
  assert.equal(result.user.username, 'alice')
  assert.equal(env.store[SESSION_REF], SESS)
  assert.deepEqual(env.writes, [['set', SESSION_REF]])
  const loginCall = env.calls[0]
  assert.equal(loginCall.method, 'POST')
  assert.equal(loginCall.body.username, 'alice')
  assert.equal(loginCall.body.password, 'secret-pw')
  assert.equal(loginCall.headers.authorization, undefined)
  assert.doesNotMatch(JSON.stringify(result), /sess_[A-Za-z0-9_-]+/)
})

test('sign-in failure maps to LOGIN_FAILED and keeps the store empty', async t => {
  const env = setup({ responder: () => fail('LOGIN_FAILED', 401) })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotSignIn({ username: 'alice', password: 'wrong' }), error => {
    assert.equal(error.details.code, 'LOGIN_FAILED')
    assert.doesNotMatch(error.message, /upstream diagnostic/)
    return true
  })
  assert.deepEqual(env.store, {})
})

test('status reports connected and passes account, subscription and payment through', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: url => url.endsWith('/v1/me') ? ok(me) : fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotStatus()
  assert.equal(result.connected, true)
  assert.equal(result.proxyBase, DEFAULT_PROXY_BASE)
  assert.equal(result.user.username, 'alice')
  assert.equal(result.subscription.active[0].planTitle, 'Monthly')
  assert.equal(result.payment.balance, 12.5)
  assert.doesNotMatch(JSON.stringify(result), /sess_[A-Za-z0-9_-]+/)
  assert.match(env.calls[0].headers.authorization, /^Bearer sess_testabc123456$/)
})

test('status without a credential reports disconnected without calling the proxy', async t => {
  const env = setup({ responder: () => fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotStatus()
  assert.equal(result.connected, false)
  assert.equal(result.proxyBase, DEFAULT_PROXY_BASE)
  assert.deepEqual(env.calls, [])
})

test('an expired session clears the credential and reports disconnected', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: () => fail('SESSION_UPSTREAM_EXPIRED', 401) })
  t.after(env.restore)
  const result = await env.rt.anbotStatus()
  assert.equal(result.connected, false)
  assert.equal(env.store[SESSION_REF], undefined)
  assert.deepEqual(env.writes, [['unset', SESSION_REF]])
})

test('plans are returned as a list', async t => {
  const plans = [{ id: 1, title: 'Monthly', subtitle: 'One month', price: 30, currency: 'CNY', duration: { unit: 'month', value: 1 }, quotaTotal: 100, quotaReset: 'monthly', methods: ['wxpay'] }]
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: url => url.endsWith('/v1/plans') ? ok({ plans }) : fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotPlans()
  assert.equal(result.plans.length, 1)
  assert.equal(result.plans[0].title, 'Monthly')
})

test('placing a qr order returns the qr payload and image', async t => {
  const order = {
    orderId: 'ORD-1', status: 'pending', amount: 9.9, currency: 'CNY', expiresAt: '2026-11-27T07:00:00Z',
    mode: 'qr', qr: { payload: 'wxpay://prepay/ORD-1', image: 'data:image/png;base64,xx' },
  }
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: url => url.endsWith('/v1/orders') ? ok(order) : fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotOrder({ planId: 1, method: 'wxpay' })
  assert.equal(result.orderId, 'ORD-1')
  assert.equal(result.mode, 'qr')
  assert.equal(result.qr.image, 'data:image/png;base64,xx')
  assert.equal(result.page, undefined)
  assert.match(env.calls[0].headers.authorization, /^Bearer /)
})

test('placing a page order returns the gateway form untouched', async t => {
  const order = {
    orderId: 'ORD-2', status: 'pending', amount: 9.9, currency: 'CNY', expiresAt: '2026-11-27T07:00:00Z',
    mode: 'page', page: { url: 'https://gateway.example.com/wechat/pay', method: 'POST', fields: { pid: '1001', sign: 'abc123', amount: '9.90' } },
  }
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: url => url.endsWith('/v1/orders') ? ok(order) : fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotOrder({ planId: 2, method: 'wxpay' })
  assert.equal(result.mode, 'page')
  assert.equal(result.page.url, 'https://gateway.example.com/wechat/pay')
  assert.equal(result.page.fields.sign, 'abc123')
  assert.equal(result.qr, undefined)
})

test('polling reaches paid and passes the subscription through', async t => {
  const subscription = { active: [{ planId: 1, planTitle: 'Monthly', amountTotal: 30, amountUsed: 0, status: 'active', endTime: '2026-12-27T00:00:00Z' }] }
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: url => url.includes('/v1/orders/ORD-1') ? ok({ orderId: 'ORD-1', status: 'paid', subscription }) : fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotOrderStatus({ orderId: 'ORD-1' })
  assert.equal(result.status, 'paid')
  assert.equal(result.subscription.active[0].planTitle, 'Monthly')
})

test('cancelling an order returns its cancelled status', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: url => url.endsWith('/cancel') ? ok({ orderId: 'ORD-1', status: 'cancelled' }) : fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotOrderCancel({ orderId: 'ORD-1' })
  assert.equal(result.status, 'cancelled')
  assert.equal(env.calls[0].method, 'POST')
})

test('an expired order maps to ORDER_EXPIRED', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: () => fail('ORDER_EXPIRED', 410) })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotOrderStatus({ orderId: 'ORD-1' }), error => {
    assert.equal(error.details.code, 'ORDER_EXPIRED')
    return true
  })
})

test('a repeat paid order maps to ORDER_ALREADY_PAID', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: () => fail('ORDER_ALREADY_PAID', 409) })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotOrder({ planId: 1, method: 'wxpay' }), error => {
    assert.equal(error.details.code, 'ORDER_ALREADY_PAID')
    return true
  })
})

test('upstream model denial maps to CREDITS_EXHAUSTED, not a network fault', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: () => fail('MODEL_UPSTREAM_DENIED', 403) })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotPlans(), error => {
    assert.equal(error.code, 'bot/refused')
    assert.equal(error.details.code, 'CREDITS_EXHAUSTED')
    assert.match(error.message, /run out of credits|plan has expired/i)
    assert.doesNotMatch(error.message, /MODEL_UPSTREAM_DENIED|403|ECONNREFUSED/)
    return true
  })
})

test('a 402 balance shortage maps to CREDITS_EXHAUSTED', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: () => fail('INSUFFICIENT_BALANCE', 402) })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotPlans(), error => {
    assert.equal(error.details.code, 'CREDITS_EXHAUSTED')
    return true
  })
})

test('an unreachable proxy maps to PROXY_UNREACHABLE', async t => {
  const env = setup({
    keys: { [SESSION_REF]: SESS },
    responder: () => { throw new TypeError('fetch failed: connect ECONNREFUSED') },
  })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotPlans(), error => {
    assert.equal(error.details.code, 'PROXY_UNREACHABLE')
    assert.doesNotMatch(error.message, /ECONNREFUSED|fetch failed/)
    return true
  })
})

test('a reachable proxy but broken body still collapses to PROXY_UNREACHABLE', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: () => new Response('not json', { status: 502 }) })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotPlans(), error => error.details.code === 'PROXY_UNREACHABLE')
})

test('proxyBase comes from the saved setting with a trailing slash stripped', async t => {
  const env = setup({ prefs: { anbot: { proxyBase: 'https://proxy.example.com/' } }, responder: () => fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotStatus()
  assert.equal(result.proxyBase, 'https://proxy.example.com')
})

test('a malformed saved proxy base falls back to the default', async t => {
  const env = setup({ prefs: { anbot: { proxyBase: 'not a url' } }, responder: () => fail('NOT_FOUND', 404) })
  t.after(env.restore)
  const result = await env.rt.anbotStatus()
  assert.equal(result.proxyBase, DEFAULT_PROXY_BASE)
})

test('connect-provider reuses addProvider with the proxy /v1 route and session key', async t => {
  const written = []
  const env = setup({
    keys: { [SESSION_REF]: SESS },
    responder: url => url.endsWith('/v1/models') ? ok([{ id: 'anbot-1', name: 'Anbot One' }]) : fail('NOT_FOUND', 404),
    addProvider: async body => { written.push(body) },
  })
  t.after(env.restore)
  const result = await env.rt.anbotConnectProvider()
  assert.equal(result.provider, PROVIDER_ID)
  assert.equal(written.length, 1)
  assert.equal(written[0].provider, 'anbot')
  assert.equal(written[0].custom, true)
  assert.equal(written[0].api, 'openai-completions')
  assert.equal(written[0].baseURL, `${DEFAULT_PROXY_BASE}/v1`)
  assert.equal(written[0].key, SESS)
  assert.deepEqual(written[0].models, [{ id: 'anbot-1', name: 'Anbot One' }])
})

test('connect-provider reports unavailable when the DSH seam cannot write routes', async t => {
  const env = setup({ keys: { [SESSION_REF]: SESS }, responder: () => ok([{ id: 'anbot-1' }]) })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotConnectProvider(), error => error.code === 'bot/unavailable')
})

test('connect-provider reports unavailable when the proxy lists no models', async t => {
  const env = setup({
    keys: { [SESSION_REF]: SESS },
    responder: () => ok([]),
    addProvider: async () => { throw new Error('addProvider should not run') },
  })
  t.after(env.restore)
  await assert.rejects(() => env.rt.anbotConnectProvider(), error => error.code === 'bot/unavailable')
})

test('no session token, sk- key or merchant param appears in account or plan views', async t => {
  const order = {
    orderId: 'ORD-3', status: 'pending', amount: 9.9, currency: 'CNY', expiresAt: '2026-11-27T07:00:00Z',
    mode: 'page', page: { url: 'https://gateway.example.com/wechat/pay', method: 'POST', fields: { pid: '1001', sign: 'abc123' } },
  }
  const env = setup({
    keys: { [SESSION_REF]: SESS },
    responder: url => {
      if (url.endsWith('/v1/me')) return ok(me)
      if (url.endsWith('/v1/plans')) return ok({ plans: [] })
      if (url.endsWith('/v1/orders')) return ok(order)
      return fail('NOT_FOUND', 404)
    },
  })
  t.after(env.restore)
  const views = [await env.rt.anbotStatus(), await env.rt.anbotPlans(), await env.rt.anbotOrder({ planId: 1, method: 'wxpay' })]
  for (const view of views) {
    const text = JSON.stringify(view)
    assert.doesNotMatch(text, /sess_[A-Za-z0-9_-]+/)
    assert.doesNotMatch(text, /sk-[A-Za-z0-9_-]+/)
  }
  // Account and plan views never carry the merchant pid/sign; only the order's gateway
  // form object does, by contract.
  assert.doesNotMatch(JSON.stringify(views[0]), /"pid"|"sign"/)
  assert.doesNotMatch(JSON.stringify(views[1]), /"pid"|"sign"/)
})

test('channel keeps anbot order and provider endpoints out of READS', () => {
  const source = readFileSync(new URL('../src/host/channel.js', import.meta.url), 'utf8')
  assert.match(source, /READS\.add\('anbot\/status'\)/)
  assert.match(source, /READS\.add\('anbot\/plans'\)/)
  for (const endpoint of ['anbot/order', 'anbot/order-status', 'anbot/order-cancel', 'anbot/connect-provider']) {
    assert.ok(!source.includes(`READS.add('${endpoint}')`), `${endpoint} must not be added to READS`)
  }
})
