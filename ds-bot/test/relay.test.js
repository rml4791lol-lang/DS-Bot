import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { install as installModels } from '../src/host/models.js'
import { install as installProviders } from '../src/host/providers.js'
import { install as installRelay, relayConfig, relayConfigFromEnv } from '../src/host/relay.js'
import { startMockRelay } from '../dev/mock-relay.mjs'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const CONFIG = { name: 'Test relay', defaultModel: 'relay-model-1' }
const TEAM = {
  version: 1,
  revision: 1,
  mainBotIds: ['m1'],
  prefs: {},
  bots: { m1: { id: 'm1', sessionId: 'm1', name: 'Anbot', role: '', instructions: '', createdAt: 1 } },
  rooms: {},
}

// A DSH enough for providers.js and relay.js: settings the route is written into,
// credentials that can be read back as well as described, and the pi-ai directory.
function makeDsh() {
  const store = new Map()
  const writes = []
  const listeners = new Map()
  let revision = 0
  let pi = { user: {}, base: {} }
  const piValue = () => ({ providers: { ...pi.base.providers, ...pi.user.providers } })
  const routes = () => Object.keys(piValue().providers)
  const services = {
    settings: {
      describe: () => [
        { ns: 'llm-deepseek', revision: 0, value: {}, user: {}, base: {} },
        { ns: 'llm-pi-ai', revision, value: piValue(), user: structuredClone(pi.user), base: structuredClone(pi.base) },
      ],
      mutate: async (ns, ops, expected) => {
        if (expected !== revision) throw new Error(`settings namespace "${ns}" changed since it was read`)
        const next = structuredClone(pi.user)
        for (const op of ops) {
          const parent = op.path.slice(0, -1).reduce((value, key) => (value[key] ??= {}), next)
          if (op.op === 'set') parent[op.path.at(-1)] = op.value
          else delete parent[op.path.at(-1)]
        }
        writes.push([ns, ops])
        pi = { ...pi, user: next }
        revision += 1
      },
    },
    credentials: {
      describe: async ref => ({ configured: store.has(ref), writable: true }),
      resolve: async ref => (store.has(ref) ? { value: store.get(ref), source: 'file' } : undefined),
      set: async (ref, value) => { store.set(ref, value); writes.push(['set', ref]) },
      unset: async (ref) => { store.delete(ref); writes.push(['unset', ref]) },
    },
  }
  const ctx = {
    on(name, listener) { listeners.set(name, listener); return () => listeners.delete(name) },
    get: name => services[name],
    llm: {
      listProviders: () => [{ id: 'deepseek-official', name: 'DeepSeek' }, ...routes().map(id => ({ id, name: piValue().providers[id].displayName ?? id }))],
      listModels: async (id) => (id === 'deepseek-official' ? [{ id: 'deepseek-flash' }] : piValue().providers[id]?.models ?? []),
      listConfigurableProviders: () => [
        { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
        ...routes().map(id => ({ provider: id, displayName: piValue().providers[id].displayName ?? id, settingsNs: 'llm-pi-ai', settingsPath: ['providers', id], declared: true })),
      ],
      discoverModels: async () => [],
    },
  }
  const rt = {
    ctx,
    state: structuredClone(TEAM),
    warned: [],
    updates: [],
    warn: (...args) => rt.warned.push(args),
    save: async () => { rt.saves = (rt.saves ?? 0) + 1 },
    botOf: id => rt.state.bots[id],
    updateBot: async (id, patch) => {
      if (patch.model !== undefined) { rt.state.bots[id].model = patch.model; rt.updates.push([id, patch.model]) }
      return rt.state.bots[id]
    },
  }
  installModels(rt)
  installProviders(rt)
  return { rt, store, writes }
}

async function relaySetup(t, { config = {}, legacyCreate = false } = {}) {
  const relay = await startMockRelay({ legacyCreate })
  t.after(() => relay.close())
  process.env.ANBOT_RELAY = JSON.stringify({ ...CONFIG, baseUrl: relay.url, ...config })
  t.after(() => { delete process.env.ANBOT_RELAY })
  const dsh = makeDsh()
  installRelay(dsh.rt)
  await dsh.rt.relayReady
  return { relay, ...dsh }
}

const providerOf = async rt => (await rt.providersView()).providers.find(provider => provider.id === 'relay')

test('without ANBOT_RELAY the relay leaves the host as it was', async () => {
  delete process.env.ANBOT_RELAY
  const { rt, writes } = makeDsh()
  installRelay(rt)
  assert.equal(rt.relayStatus, undefined)
  assert.equal(rt.relayLogin, undefined)
  assert.deepEqual(writes, [])
})

test('the address allows https, and http only on this machine', () => {
  assert.deepEqual(relayConfig({ name: 'Relay', baseUrl: 'https://relay.example/', defaultModel: 'm1' }), { name: 'Relay', baseUrl: 'https://relay.example', defaultModel: 'm1' })
  assert.equal(relayConfig({ name: 'Relay', baseUrl: 'http://127.0.0.1:8870', defaultModel: 'm1' }).baseUrl, 'http://127.0.0.1:8870')
  assert.throws(() => relayConfig({ name: 'Relay', baseUrl: 'http://relay.example', defaultModel: 'm1' }), /https/)
  assert.throws(() => relayConfig({ name: 'Relay', baseUrl: 'ftp://relay.example', defaultModel: 'm1' }), /https/)
  assert.throws(() => relayConfig('{bad json'), /JSON/)
  assert.throws(() => relayConfig({ name: '', baseUrl: 'https://relay.example', defaultModel: 'm1' }), /name/)
  assert.equal(relayConfigFromEnv({}), undefined)
})

test('startup registers the relay provider through addProvider, without a key', async (t) => {
  const { rt, writes, store } = await relaySetup(t)
  const provider = await providerOf(rt)
  assert.equal(provider.name, 'Test relay')
  assert.equal(provider.custom, true)
  assert.deepEqual(provider.declaredModels.map(model => model.id), ['relay-model-1'])
  assert.deepEqual(provider.key, { configured: false, writable: true })
  assert.equal(store.size, 0)
  assert.ok(writes.some(([ns, ops]) => ns === 'llm-pi-ai' && ops[0].value.apiKeyEnv === 'RELAY_API_KEY'))
  const status = await rt.relayStatus()
  assert.equal(status.configured, true)
  assert.equal(status.loggedIn, false)
  assert.equal(status.quota, null)
})

test('sign-in creates an Anbot token, keys the provider and reads the real quota', async (t) => {
  const { rt, relay, store } = await relaySetup(t)
  const status = await rt.relayLogin({ username: 'smoke-user', password: 'smoke-pass' })
  assert.equal(status.loggedIn, true)
  assert.equal(status.username, 'smoke-user')
  assert.equal(status.quota, 750000)
  assert.equal(status.used, 250000)
  assert.equal(status.unit, 'quota')
  assert.equal(status.modelCount, 2)
  assert.equal(status.defaultModel, 'relay-model-1')
  assert.equal(status.keyConfigured, true)
  assert.equal(status.ready, true)
  assert.deepEqual(relay.tokens.map(token => token.name), ['Anbot'])
  // The model pick did not wait for the user, and the team default points at it.
  assert.deepEqual(rt.updates, [['m1', 'relay/relay-model-1']])
  assert.equal(rt.state.prefs.defaultBotModel, 'relay/relay-model-1')
  // The refresh cookie and user name are in the credential store, never in state.json.
  assert.ok(store.has('ANBOT_RELAY_REFRESH'))
  assert.equal(store.get('ANBOT_RELAY_USERNAME'), 'smoke-user')
  assert.equal(JSON.stringify(rt.state).includes('mock-refresh'), false)
  assert.equal((await providerOf(rt)).key.configured, true)
})

test('a wrong password stores nothing and says why', async (t) => {
  const { rt, relay, store } = await relaySetup(t)
  await assert.rejects(rt.relayLogin({ username: 'smoke-user', password: 'wrong' }), /account or password is wrong/)
  assert.equal(store.size, 0)
  assert.deepEqual(relay.tokens, [])
  assert.equal((await providerOf(rt)).key.configured, false)
  assert.equal(rt.state.prefs.defaultBotModel, undefined)
  assert.deepEqual(rt.updates, [])
})

test('an older relay that returns the token in the create answer is used too', async (t) => {
  const { rt, relay } = await relaySetup(t, { legacyCreate: true })
  const status = await rt.relayLogin({ username: 'smoke-user', password: 'smoke-pass' })
  assert.equal(status.loggedIn, true)
  assert.equal(status.ready, true)
  assert.deepEqual(relay.tokens.map(token => token.name), ['Anbot'])
  const keyCalls = relay.calls.filter(call => /\/api\/token\/\d+\/key/.test(call.path))
  assert.equal(keyCalls.length, 0)
})

test('pasting a token keys the provider and logout leaves that token alone', async (t) => {
  const { rt, relay } = await relaySetup(t)
  const login = await fetch(`${relay.url}/api/user/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'smoke-user', password: 'smoke-pass' }),
  })
  const access = (await login.json()).data.access_token
  const auth = { authorization: `Bearer ${access}` }
  const created = await fetch(`${relay.url}/api/token/`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ name: 'Mine' }) })
  const id = (await created.json()).data.id
  const key = (await (await fetch(`${relay.url}/api/token/${id}/key`, { method: 'POST', headers: auth })).json()).data.key
  const status = await rt.relayKey({ key })
  assert.equal(status.keyConfigured, true)
  assert.equal(status.loggedIn, false)
  assert.equal(status.ready, true)
  assert.deepEqual(rt.updates, [['m1', 'relay/relay-model-1']])
  await rt.relayLogout()
  assert.deepEqual(relay.tokens.map(token => token.name), ['Mine'])
  assert.equal((await providerOf(rt)).key.configured, false)
})

test('logout removes the token Anbot made and clears the key and the sign-in', async (t) => {
  const { rt, relay, store } = await relaySetup(t)
  await rt.relayLogin({ username: 'smoke-user', password: 'smoke-pass' })
  const status = await rt.relayLogout()
  assert.equal(status.loggedIn, false)
  assert.equal(status.keyConfigured, false)
  assert.deepEqual(relay.tokens, [])
  assert.equal(store.has('ANBOT_RELAY_REFRESH'), false)
  assert.equal(store.has('ANBOT_RELAY_USERNAME'), false)
})

test('an expired access token is refreshed; an expired refresh cookie signs out', async (t) => {
  const { rt, relay, store } = await relaySetup(t)
  await rt.relayLogin({ username: 'smoke-user', password: 'smoke-pass' })
  relay.expireAccessTokens()
  const refreshed = await rt.relayStatus()
  assert.equal(refreshed.loggedIn, true)
  assert.equal(refreshed.quota, 750000)
  assert.ok(relay.calls.some(call => call.path === '/api/user/auth/refresh'))
  relay.expireAccessTokens()
  relay.expireRefreshTokens()
  const ended = await rt.relayStatus()
  assert.equal(ended.loggedIn, false)
  assert.equal(ended.quota, null)
  assert.equal(store.has('ANBOT_RELAY_REFRESH'), false)
})

test('a default model the relay does not list changes nothing and gives a reason', async (t) => {
  const { rt } = await relaySetup(t, { config: { defaultModel: 'absent-model' } })
  const status = await rt.relayLogin({ username: 'smoke-user', password: 'smoke-pass' })
  assert.equal(status.loggedIn, true)
  assert.equal(status.ready, false)
  assert.equal(status.reason, 'The default model is not on the relay')
  assert.equal(rt.state.prefs.defaultBotModel, undefined)
  assert.deepEqual(rt.updates, [])
  assert.equal(rt.state.bots.m1.model, undefined)
})

test('the status carries no key, access token or cookie', async (t) => {
  const { rt, store } = await relaySetup(t)
  await rt.relayLogin({ username: 'smoke-user', password: 'smoke-pass' })
  const text = JSON.stringify(await rt.relayStatus())
  assert.equal(/sk-\w/.test(text), false)
  assert.equal(text.includes(store.get('ANBOT_RELAY_REFRESH')), false)
  assert.equal(text.includes('mock-access'), false)
})

// The channel is where "user only" and "not on a reading host" are enforced.
function runtimeSetup(t, env) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-relay-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  t.after(() => removeHome(home))
  process.env.DSH_HOME = home
  if (env === undefined) delete process.env.ANBOT_RELAY
  else process.env.ANBOT_RELAY = env
  t.after(() => { delete process.env.ANBOT_RELAY; delete process.env.DSH_HOME })
  const dsh = makeDsh()
  const ctx = fakeContext({ services: { settings: dsh.rt.ctx.get('settings'), credentials: dsh.rt.ctx.get('credentials'), llm: dsh.rt.ctx.llm } })
  // providers.js reads `ctx.llm` directly as well as through the service.
  ctx.llm = dsh.rt.ctx.llm
  const rt = createRuntime(ctx, { home })
  return { ctx, home, rt }
}

test('the channel refuses relay writes from a remote device and from a reading host', async (t) => {
  const relay = await startMockRelay()
  t.after(() => relay.close())
  const { ctx, rt } = runtimeSetup(t, JSON.stringify({ ...CONFIG, baseUrl: relay.url }))
  t.after(() => ctx.dispose())
  await rt.relayReady
  const remote = await rt.channelCall('relay-login', { username: 'smoke-user', password: 'smoke-pass' }, undefined, true)
  assert.equal(remote.ok, false)
  assert.equal(remote.error.message, 'The relay account is set up on the computer')
  // A reading host may read the status but not write the account.
  rt.readOnly = () => 'Another dsh has this Bot team open'
  const read = await rt.channelCall('relay-status', {})
  assert.equal(read.ok, true)
  assert.equal(read.value.configured, true)
  const refused = await rt.channelCall('relay-key', { key: 'sk-test' })
  assert.equal(refused.ok, false)
  assert.equal(refused.error.message, 'Another dsh has this Bot team open')
})

test('the channel answers a status without a relay, and refuses its writes', async (t) => {
  const { ctx, rt } = runtimeSetup(t, undefined)
  t.after(() => ctx.dispose())
  const status = await rt.channelCall('relay-status', {})
  assert.equal(status.ok, true)
  assert.equal(status.value.configured, false)
  const answer = await rt.channelCall('relay-login', { username: 'a', password: 'b' })
  assert.equal(answer.ok, false)
  assert.match(answer.error.message, /relay is not set up/)
})
