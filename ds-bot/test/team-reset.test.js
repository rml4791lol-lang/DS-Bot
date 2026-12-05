import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { countTree, backupHome } from '../src/host/team-reset.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TEAM = {
  version: 1,
  mainBotIds: ['chief'],
  workspaceId: 'w1',
  bots: {
    chief: { id: 'chief', sessionId: 'chief', name: 'Chief', role: 'Chief of Staff', instructions: '', color: 'deepseek', avatar: { shape: 'anbot' }, createdAt: 1 },
    worker: { id: 'worker', sessionId: 'worker', name: 'Worker', role: 'Writer', instructions: '', managers: ['chief'], createdAt: 2 },
  },
  rooms: {
    r1: {
      id: 'r1', sessionId: 'r1', name: 'Design', members: ['chief', 'worker'], admin: 'chief',
      sessions: {}, segments: {}, log: [], notice: '', mode: 'everyone',
      goal: { id: 'g1', status: 'active', title: 'Ship the site', objective: 'Ship it', acceptance: 'It works', stages: [], current: 0, checks: [], constraints: [], by: 'user', createdAt: 1, updatedAt: 1, events: [], counter: { stage: 0, task: 0 }, nudges: 0 },
    },
  },
  works: { w1: { from: 'chief', to: 'worker', ref: 'W1', state: 'open', open: [], results: [], at: 1 } },
  closedWorks: {},
  exchanges: [{ a: 'chief', b: 'worker', text: 'hello', at: 1 }],
  exchangeTurns: {},
  questions: {},
  prefs: {},
  revision: 1,
}

function seedHome(t, team = TEAM) {
  const root = mkdtempSync(join(tmpdir(), 'ds-bot-reset-'))
  const home = join(root, 'bot')
  mkdirSync(home)
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  mkdirSync(join(home, 'segment-notes'))
  writeFileSync(join(home, 'segment-notes', 'note.md'), '# handover note\n')
  mkdirSync(join(home, 'ledger'))
  writeFileSync(join(home, 'ledger', 'pair-chief-worker.jsonl'), '{"at":1}\n')
  t.after(() => removeHome(root))
  return { root, home }
}

function start(t, home) {
  const root = dirname(home)
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = root
  const ctx = fakeContext()
  const workspaces = new Map()
  const archived = []
  const sent = []
  let sessions = 0
  ctx.logger.warn = () => {}
  Object.assign(ctx, {
    workspaceRegistry: {
      archivedSessionIds: [],
      get: id => workspaces.get(id),
      resolveByPath: async path => [...workspaces.values()].find(workspace => workspace.path === path),
      create: async (path) => {
        const workspace = { id: `w${workspaces.size + 1}`, path }
        workspaces.set(workspace.id, workspace)
        return workspace
      },
      archiveSession: async (sessionId, options) => { archived.push([sessionId, options]) },
      unarchiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: `s${++sessions}` }),
      resolveAgent: async sessionId => ({ agent: { session: { id: sessionId }, followup: message => sent.push({ sessionId, message }) } }),
      selectModel: async () => {},
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => {
    route = options
    return register(options)
  }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const stop = async () => {
    await ctx.dispose()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
  return { call, stop, rt, archived, sent }
}

const saved = home => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
const backups = root => readdirSync(root).filter(name => name.startsWith('bot-backup-'))

test('team-reset backs up the whole data folder, clears the team through its delete paths, and records the result', async (t) => {
  const { root, home } = seedHome(t)
  const { call, stop, archived } = start(t, home)
  t.after(stop)
  // Loading the team writes its lock and one-time migrations; the backup covers that
  // settled folder, as it would in the running product.
  assert.equal((await call('state')).ok, true)
  const before = await countTree(home)
  const answer = await call('team-reset')
  assert.equal(answer.ok, true, JSON.stringify(answer))
  const result = answer.value
  assert.equal(result.files, before.files)
  assert.equal(result.bytes, before.bytes)
  assert.equal(result.deleted.bots, 2)
  assert.equal(result.deleted.groups, 1)
  assert.equal(result.deleted.goals, 1)
  assert.equal(result.deleted.works, 1)
  assert.ok(existsSync(result.backup), result.backup)
  assert.equal(dirname(result.backup), root)
  assert.deepEqual(await countTree(result.backup), before)

  const state = saved(home)
  const bots = Object.values(state.bots)
  assert.equal(bots.length, 1, 'one fresh Bot is left')
  assert.equal(bots[0].name, 'Chief')
  assert.notEqual(bots[0].id, 'chief', 'the old Anbot is gone')
  assert.equal(state.mainBotIds.length, 1)
  assert.equal(state.mainBotIds[0], bots[0].id)
  assert.deepEqual(state.rooms, {})
  assert.deepEqual(state.works, {})
  assert.deepEqual(state.closedWorks, {})
  assert.equal(state.teamReset.at, result.at)
  assert.equal(state.teamReset.backup, result.backup)
  assert.equal(state.teamReset.files, result.files)
  assert.equal(state.teamReset.bytes, result.bytes)
  assert.deepEqual(state.teamReset.deleted, result.deleted)
  assert.ok(archived.some(([id]) => id === 'r1'), 'the group Session is archived')
  assert.ok(archived.some(([id]) => id === 'worker'), 'the deleted Bot Session is archived')
  const view = (await call('state')).value
  assert.equal(view.dataPath, home, 'the Team page can name the backup location')
  assert.equal(view.teamReset.backup, result.backup, 'the view carries the last reset')
})

test('the backup is checked file by file; a copy that loses a file stops the reset', async (t) => {
  const { root, home } = seedHome(t)
  let target
  const lossyCopy = async (from, to, options) => {
    target = to
    await cp(from, to, options)
    const stray = join(to, 'ledger', 'pair-chief-worker.jsonl')
    // A copy missing one source file is what the check exists for.
    const { rm } = await import('node:fs/promises')
    await rm(stray)
  }
  await assert.rejects(
    backupHome(home, { copy: lossyCopy }),
    error => error.code === 'bot/reset-backup-mismatch' && /does not match the data folder/.test(error.message),
  )
  assert.ok(target !== undefined && existsSync(target), 'the partial copy is left for a person to inspect')
  // Nothing in the source moved: the backup step never deletes.
  assert.equal(saved(home).bots.chief.name, 'Chief')
  assert.equal(backups(root).length, 1)
})

test('a backup that cannot be written stops before any Bot is deleted', async (t) => {
  const { root, home } = seedHome(t)
  const { call, stop } = start(t, home)
  t.after(stop)
  // Load first, so the fixture's one-time migrations are already saved.
  assert.equal((await call('state')).ok, true)
  const before = readFileSync(join(home, 'state.json'), 'utf8')
  chmodSync(root, 0o555)
  try {
    const answer = await call('team-reset')
    assert.equal(answer.ok, false, JSON.stringify(answer))
    assert.equal(backups(root).length, 0)
    assert.equal(readFileSync(join(home, 'state.json'), 'utf8'), before)
    assert.equal(Object.keys(saved(home).bots).length, 2)
  } finally {
    chmodSync(root, 0o755)
  }
})

test('a host that only reads the team refuses team-reset with bot/read-only', async (t) => {
  const { root, home } = seedHome(t)
  writeFileSync(join(home, 'state.lock'), JSON.stringify({ pid: process.ppid, host: hostname(), token: 'other' }))
  const { call, stop } = start(t, home)
  t.after(stop)
  const answer = await call('team-reset')
  assert.equal(answer.ok, false)
  assert.equal(answer.error.code, 'bot/read-only')
  assert.equal(backups(root).length, 0)
  assert.equal(Object.keys(saved(home).bots).length, 2)
})

test('two resets in a row keep both backups', async (t) => {
  const { root, home } = seedHome(t)
  const { call, stop } = start(t, home)
  t.after(stop)
  const first = await call('team-reset')
  assert.equal(first.ok, true, JSON.stringify(first))
  const second = await call('team-reset')
  assert.equal(second.ok, true, JSON.stringify(second))
  const names = backups(root).sort()
  assert.equal(names.length, 2)
  assert.notEqual(first.value.backup, second.value.backup)
  assert.ok(existsSync(first.value.backup), 'the first backup was not overwritten')
  assert.ok(existsSync(second.value.backup))
  const state = saved(home)
  assert.equal(state.teamReset.backup, second.value.backup)
  const secondCopy = await countTree(second.value.backup)
  assert.equal(secondCopy.files, second.value.files)
  assert.equal(secondCopy.bytes, second.value.bytes)
  // The two copies hold different teams: the first has both old Bots, the second the fresh one.
  const firstState = JSON.parse(readFileSync(join(first.value.backup, 'state.json'), 'utf8'))
  const secondState = JSON.parse(readFileSync(join(second.value.backup, 'state.json'), 'utf8'))
  assert.equal(Object.keys(firstState.bots).length, 2)
  assert.equal(Object.keys(secondState.bots).length, 1)
})
