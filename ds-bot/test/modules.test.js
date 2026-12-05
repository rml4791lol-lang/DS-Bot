import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { MODULES } from '../src/host/modules.js'

const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 },
    w1: { id: 'w1', name: 'Writer', role: '', instructions: '', createdAt: 2, color: 'blue', avatar: { shape: 'blob' } },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

function setup(t, sites) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-modules-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  if (sites !== undefined) writeFileSync(join(home, 'sites.json'), JSON.stringify({ version: 1, groups: [], sites }))
  const ctx = fakeContext()
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { ctx.route = route; return register(route) }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await ctx.route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  return { home, call, rt }
}

test('modules lists the prototype declarations and starts every module off', async (t) => {
  const { call } = setup(t)
  const answer = await call('modules', {})
  assert.equal(answer.ok, true, JSON.stringify(answer))
  const list = answer.value
  assert.deepEqual(list.map(module => module.id), ['desk', 'files', 'notes', 'sites', 'video', 'board', 'circle', 'home'])
  // The host serves the declaration and record, not the display text.
  assert.equal(list.some(module => 'name' in module || 'what' in module), false)
  assert.deepEqual(list.map(module => module.plugin), [null, null, null, 'builtin:sites', null, null, null, null])
  // The client registers exactly one module page; the provider list is the same set.
  assert.deepEqual(MODULES.filter(module => module.plugin !== null).map(module => module.id), ['sites'])
  assert.deepEqual(list.map(module => [module.on, module.bots, module.line]), MODULES.map(() => [false, [], null]))
})

test('a module without a tool cannot be turned on', async (t) => {
  const { call } = setup(t)
  for (const id of ['desk', 'video', 'home']) {
    const answer = await call('module-set', { id, on: true })
    assert.equal(answer.ok, false, JSON.stringify(answer))
    assert.match(answer.error.message, /no tool yet/)
  }
  const off = await call('module-set', { id: 'desk', on: false })
  assert.equal(off.ok, true)
})

test('an unknown module id is refused', async (t) => {
  const { call } = setup(t)
  const answer = await call('module-set', { id: 'nope', on: true })
  assert.equal(answer.ok, false)
  assert.match(answer.error.message, /No such module/)
})

test('a Bot that is not in the roster cannot be put on a module', async (t) => {
  const { call } = setup(t)
  for (const bots of [['ghost'], ['m1', 'ghost'], [42]]) {
    const answer = await call('module-set', { id: 'sites', bots })
    assert.equal(answer.ok, false, JSON.stringify(answer))
    assert.match(answer.error.message, /No such Bot/)
  }
})

test('turning sites on and naming its Bots is saved and read back', async (t) => {
  const { home, call } = setup(t)
  const on = await call('module-set', { id: 'sites', on: true })
  assert.equal(on.ok, true, JSON.stringify(on))
  const sites = on.value.find(module => module.id === 'sites')
  assert.equal(sites.on, true)
  assert.deepEqual(sites.bots, [])

  const crew = await call('module-set', { id: 'sites', bots: ['w1', 'm1', 'w1'] })
  assert.equal(crew.ok, true)
  const named = crew.value.find(module => module.id === 'sites')
  assert.deepEqual(named.bots.map(bot => bot.id), ['w1', 'm1'])
  assert.equal(named.bots[0].name, 'Writer')
  assert.equal(named.bots[0].color, 'blue')
  assert.deepEqual(named.bots[0].avatar, { shape: 'blob' })

  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.deepEqual(saved.modules.sites, { on: true, bots: ['w1', 'm1'] })
  const read = await call('modules', {})
  assert.equal(read.value.find(module => module.id === 'sites').on, true)
  assert.deepEqual(read.value.find(module => module.id === 'sites').bots.map(bot => bot.name), ['Writer', 'Chief'])
})

test('the sites line comes from the site directory the host already keeps', async (t) => {
  const { call } = setup(t, [
    { id: 's1', name: 'One', url: 'https://one.example', health: { status: 'online' } },
    { id: 's2', name: 'Two', url: 'https://two.example', health: { status: 'online' } },
    { id: 's3', name: 'Three', url: 'https://three.example', health: { status: 'offline' } },
  ])
  const sites = (await call('modules', {})).value.find(module => module.id === 'sites')
  assert.deepEqual(sites.line, { kind: 'sites', online: 2 })
  // A module without a provider has nothing to say.
  assert.equal((await call('modules', {})).value.find(module => module.id === 'desk').line, null)
})
