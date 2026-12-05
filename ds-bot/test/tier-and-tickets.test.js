// #81 batch 0: the three tiers hold at runtime, a work is a Ticket with a Mandate, the
// report has six states, and a project folder's `.anbot/` loads only once trusted.
import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeApproval, fakeContext } from './fake-ctx.js'
import { formatDefinition } from '../src/host/workflow-definitions.js'

const ASK_TOOLS = ['ask_user', 'show_view', 'request_secret', 'request_connector', 'prepare_ds_bot_issue']
const ASK_GLOBAL = ['ask_user_question', 'browser_handoff', 'computer_handoff']
const PROFESSIONAL_REFUSAL = /professional Bot does not talk with people/
const PROFESSIONAL_ASK_REFUSAL = /professional Bot does not ask the user/

const seed = () => ({
  version: 1,
  mainBotIds: ['anbot', 'lead'],
  bots: {
    anbot: { id: 'anbot', name: 'Anbot', role: 'Chief', sessionId: 'anbot', createdAt: 1 },
    lead: { id: 'lead', name: 'Lead', role: 'Lead', sessionId: 'lead', createdAt: 2 },
    writer: {
      id: 'writer', name: 'Writer', role: 'Write', sessionId: 'writer', createdAt: 3, managers: ['lead'],
      segments: [{ sessionId: 'writer-old', endedAt: 4 }],
      tasks: [{ id: 'task-1', title: 'Draft', status: 'running', sessionId: 'writer-task', workId: 'work-ready', startedAt: 5 }],
    },
    coder: { id: 'coder', name: 'Coder', role: 'Code', sessionId: 'coder', createdAt: 6, managers: ['lead'] },
  },
  rooms: {
    r1: {
      id: 'r1', name: 'Ops', members: ['anbot', 'lead', 'writer', 'coder'], mode: 'admin', admin: 'anbot',
      sessions: { anbot: 'room-anbot', lead: 'room-lead', writer: 'room-writer', coder: 'room-coder' },
      log: [], seq: 0, seen: {},
    },
  },
  works: {
    'work-ready': {
      id: 'work-ready', state: 'open', from: 'lead', to: 'writer', goal: 'Draft',
      attempt: { id: 'a1', status: 'working' },
      verification: { state: 'verified', evidenceIds: ['e1'] },
      evidence: [{ attemptId: 'a1', kind: 'artifact' }],
      open: [], results: [], at: 1,
    },
  },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  prefs: {},
  revision: 1,
})

async function start(t, { approval = 'allowed-once' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-tier-'))
  const team = join(home, 'team')
  mkdirSync(team, { recursive: true })
  writeFileSync(join(home, 'state.json'), JSON.stringify(seed()))
  const approvals = fakeApproval(approval)
  const ctx = fakeContext({
    services: {
      approval: approvals,
      sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
      permissionPresets: {
        catalog: () => ({ defaultPreset: 'workspace-write' }),
        resolve: name => ({ sandbox: 'workspace-write', value: name }),
        current: () => 'workspace-write',
      },
    },
  })
  const agents = new Map()
  const prompts = []
  const registered = new Map()
  const denied = new Map()
  const agentOf = (sessionId) => {
    if (!agents.has(sessionId)) {
      const calls = []
      const held = []
      const list = (name) => {
        if (!registered.has(name)) registered.set(name, [])
        return registered.get(name)
      }
      const deny = (name) => {
        if (!denied.has(name)) denied.set(name, [])
        return denied.get(name)
      }
      const keep = message => { calls.push(message); held.push(message) }
      const agent = {
        id: sessionId,
        session: { id: sessionId, requestHeader: () => undefined, snapshotEvents: () => [] },
        calls,
        inbox: {
          nextStep: [],
          nextTurn: held,
          remove(id) {
            for (const lane of [this.nextStep, this.nextTurn]) {
              const at = lane.findIndex(message => message.id === id)
              if (at !== -1) { lane.splice(at, 1); return true }
            }
            return false
          },
        },
        followup: keep,
        steer: keep,
        cancel() {},
        ctx: {
          tools: {
            register: (tool) => { list(sessionId).push(tool.name); return () => {} },
            restrict: (filter) => { deny(sessionId).push([...filter.deny]); return () => {} },
          },
          on: () => () => {},
          effect: execute => execute(),
        },
      }
      agents.set(sessionId, agent)
    }
    return agents.get(sessionId)
  }
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: id => (id === 'w1' ? { id: 'w1', path: team } : undefined),
      list: () => [{ id: 'w1', path: team }],
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: `s${agents.size + 1}` }),
      resolveAgent: async id => ({ agent: agentOf(id) }),
      selectModel: async () => {},
      prompt: async (request) => { prompts.push(request) },
      page: async () => ({ records: [], hasMore: false }),
      inspect: async () => ({ events: [] }),
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  ctx.tools.schemas = () => ['read', ...ASK_TOOLS, ...ASK_GLOBAL].map(name => ({ name }))
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  t.after(async () => {
    await ctx.dispose()
    removeHome(home)
  })
  let seq = 0
  const emit = (id, type, data) => {
    for (const listener of ctx.listeners.get('session/event') ?? []) {
      if (listener.length >= 2) listener({ id }, { type, seq: ++seq, data })
    }
  }
  const tool = (name, args, sessionId, exec = {}) => rt.teamTools.find(def => def.name === name).execute(args, { agent: { id: sessionId }, ...exec })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', {
    method: 'POST', body: JSON.stringify({ endpoint, payload }),
  }))).json()
  const round = (t, message) => {
    emit('r1', 'user/message', message)
    let result
    const stop = new AbortController()
    t.after(() => stop.abort())
    void tool('group_relay', {}, 'r1', { callId: `c-${seq}`, signal: stop.signal }).then((value) => { result = value })
    return { read: () => result, stop: () => stop.abort() }
  }
  const waitFor = async (check, ms = 3000) => {
    const until = Date.now() + ms
    while (!check() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20))
    assert.ok(check(), 'condition not reached')
  }
  await tool('list_bots', {}, 'anbot')
  return { home, team, ctx, rt, agents, agentOf, prompts, registered, denied, emit, tool, call, round, waitFor }
}

// A user message reaches only a Main Bot in a group; a professional Bot is not called.
const userMessage = text => ({ content: [{ type: 'text', text }], source: { kind: 'user' } })

test('a professional Bot\'s session carries no ask-the-user tool; a Main Bot keeps them', async (t) => {
  const host = await start(t)
  const agentFor = (sessionId) => host.agentOf(sessionId)
  await host.ctx.emitAsync('agent/created', { agent: agentFor('writer') })
  await host.ctx.emitAsync('agent/created', { agent: agentFor('lead') })
  for (const name of ASK_TOOLS) {
    assert.ok(!host.registered.get('writer').includes(name), `Writer was offered ${name}`)
    assert.ok(host.registered.get('lead').includes(name), `Lead was not offered ${name}`)
  }
  for (const name of ASK_GLOBAL) {
    assert.ok(host.denied.get('writer').some(names => names.includes(name)), `Writer did not mask ${name}`)
  }
  assert.ok(!host.denied.get('lead').some(names => names.includes('browser_handoff')), 'Lead masked browser_handoff')
  // The guard refuses every one of them even if a profile serves it anyway.
  const reasonFor = (name, sessionId) => host.ctx.guards
    .map(check => check({ name, agent: { id: sessionId } }))
    .find(reason => reason !== undefined)
  for (const name of [...ASK_TOOLS, ...ASK_GLOBAL]) {
    assert.match(reasonFor(name, 'writer'), PROFESSIONAL_ASK_REFUSAL)
  }
  assert.equal(reasonFor('ask_user', 'lead'), undefined)
  assert.equal(reasonFor('browser_handoff', 'lead'), undefined)
  assert.match(reasonFor('ask_user_question', 'lead'), /Bots cannot use ask_user_question/)
})

test('the user channel refuses a professional Bot\'s own chat, its earlier part and its group session', async (t) => {
  const host = await start(t)
  for (const sessionId of ['writer', 'writer-old', 'room-writer']) {
    const answer = await host.call('send', { sessionId, text: 'Hello' })
    assert.equal(answer.ok, false)
    assert.equal(answer.error?.code, 'bot/refused')
    assert.match(answer.error?.message, PROFESSIONAL_REFUSAL)
  }
  assert.equal(host.prompts.length, 0)
  assert.equal(host.agentOf('writer').calls.length, 0)
  assert.equal(host.agentOf('room-writer').calls.length, 0)
  // A Main Bot's chat and the group's own Session still take the user's message.
  const lead = await host.call('send', { sessionId: 'lead', text: 'Hello' })
  assert.equal(lead.ok, true)
  assert.equal(host.prompts.length, 1)
  const room = await host.call('send', { sessionId: 'r1', text: 'Hello all' })
  assert.equal(room.ok, true)
  assert.equal(host.prompts.length, 2)
})

test('a user\'s group message calls the admin, not a professional member it mentions', async (t) => {
  const host = await start(t)
  const handle = host.round(t, userMessage('@Writer please draft this'))
  await host.waitFor(() => host.agentOf('room-anbot').calls.length === 1)
  assert.equal(host.agentOf('room-writer').calls.length, 0, 'the professional Bot was called')
  assert.equal(host.agentOf('room-coder').calls.length, 0)
  assert.equal(host.agentOf('room-lead').calls.length, 0)
  // The admin reads the mention and hands the work on itself.
  assert.match(host.agentOf('room-anbot').calls[0].content.map(block => block.text ?? '').join('\n'), /@Writer/)
  handle.stop()
})

test('in everyone mode a plain user message queues the Main Bots, never a professional one', async (t) => {
  const host = await start(t)
  host.rt.state.rooms.r1.mode = 'everyone'
  const handle = host.round(t, userMessage('Good morning'))
  await host.waitFor(() => host.agentOf('room-anbot').calls.length === 1)
  const round = [...host.rt.roomProgress.values()].find(entry => entry.roomId === 'r1')
  assert.deepEqual([...round.slots].map(slot => slot.id).sort(), ['anbot', 'lead'])
  assert.equal(host.agentOf('room-writer').calls.length, 0)
  assert.equal(host.agentOf('room-coder').calls.length, 0)
  handle.stop()
})

test('answering a stale card in a professional Bot\'s session is refused too', async (t) => {
  const host = await start(t)
  host.rt.state.questions.writer = { id: 'q1', question: 'Choose?', options: [{ label: 'A' }], askedAt: 1 }
  host.rt.state.views.writer = { id: 'v1', title: 'Pick', view: { type: 'confirm', id: 'go' }, askedAt: 1 }
  const question = await host.call('answer-question', { sessionId: 'writer', questionId: 'q1', answer: { selected: ['A'] } })
  assert.equal(question.ok, false)
  assert.match(question.error?.message, PROFESSIONAL_REFUSAL)
  assert.ok(host.rt.state.questions.writer !== undefined, 'the question card was claimed')
  const view = await host.call('view-reply', { sessionId: 'writer', viewId: 'v1', action: 'go', values: {} })
  assert.equal(view.ok, false)
  assert.match(view.error?.message, PROFESSIONAL_REFUSAL)
  assert.ok(host.rt.state.views.writer !== undefined, 'the view card was claimed')
  assert.equal(host.prompts.length, 0)
  assert.equal(host.agentOf('writer').calls.length, 0)
})

test('a user follow-up to a professional Bot\'s background task is refused', async (t) => {
  const host = await start(t)
  const answer = await host.call('bot-task-send', { botId: 'writer', taskId: 'task-1', text: 'Please change it' })
  assert.equal(answer.ok, false)
  assert.equal(answer.error?.code, 'bot/refused')
  assert.match(answer.error?.message, PROFESSIONAL_REFUSAL)
  assert.equal(host.agentOf('writer-task').calls.length, 0)
})

test('an open work stores the Ticket and Mandate fields, and leaves them out when not given', async (t) => {
  const host = await start(t)
  await host.rt.openWork('work-full', {
    from: 'lead', to: 'writer', goal: 'Draft the note',
    acceptance: 'The note is complete', evidenceRequired: 'The test output', scope: 'Only docs/', budget: '30 min',
  })
  await host.rt.openWork('work-bare', { from: 'lead', to: 'writer', goal: 'Draft it' })
  const full = host.rt.state.works['work-full']
  assert.equal(full.acceptance, 'The note is complete')
  assert.equal(full.evidenceRequired, 'The test output')
  assert.equal(full.scope, 'Only docs/')
  assert.equal(full.budget, '30 min')
  const bare = host.rt.state.works['work-bare']
  assert.equal(bare.acceptance, undefined)
  assert.equal(bare.evidenceRequired, undefined)
  assert.equal(bare.scope, undefined)
  assert.equal(bare.budget, undefined)
})

test('delegate_work passes the ticket fields into the work record', async (t) => {
  const host = await start(t)
  const answer = await host.tool('delegate_work', {
    to: 'Writer', goal: 'Draft the note',
    acceptance: 'The note is complete', evidence_required: 'The test output', scope: 'Only docs/', budget: '30 min',
  }, 'lead', { callId: 'd1' })
  assert.match(answer, /Delegated work|work #|Delegated/)
  await host.waitFor(() => Object.values(host.rt.state.works).some(work => work.from === 'lead' && work.goal?.startsWith('Draft the note')))
  const work = Object.values(host.rt.state.works).find(entry => entry.from === 'lead' && entry.goal?.startsWith('Draft the note'))
  assert.equal(work.evidenceRequired, 'The test output')
  assert.equal(work.scope, 'Only docs/')
  assert.equal(work.budget, '30 min')
})

test('the roster carries each background task\'s report from its work', async (t) => {
  const host = await start(t)
  const task = host.rt.taskViewOf(host.rt.state.bots.writer).find(entry => entry.id === 'task-1')
  assert.deepEqual(task.report, { state: 'ready', evidence: 1 })
  host.rt.state.works['work-ready'].verification = { state: 'pending' }
  const moving = host.rt.taskViewOf(host.rt.state.bots.writer).find(entry => entry.id === 'task-1')
  assert.deepEqual(moving.report, { state: 'progress' })
})

test('a project folder\'s .anbot/workflows is read only after the folder is trusted', async (t) => {
  const host = await start(t)
  const project = join(host.home, 'project')
  const dir = join(project, '.anbot', 'workflows')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'demo.wf.js'), formatDefinition({ name: 'Demo', description: 'A demo', script: 'return 1' }))
  const untrusted = host.rt.workflowDefinitionsView(project)
  assert.deepEqual(untrusted.items, [])
  assert.deepEqual(untrusted.warnings, [{ folder: project, reason: 'untrusted' }])
  // The approval of a working folder is what trusts it.
  await host.rt.approveFolder(
    { name: 'working_directory', agent: { id: 'writer', session: { id: 'writer' } }, callId: 'c1' },
    { path: project, botId: 'writer', who: { en: 'Writer', zh: 'Writer' } },
  )
  assert.equal(host.rt.isTrustedFolder(project), true)
  const trusted = host.rt.workflowDefinitionsView(project)
  assert.deepEqual(trusted.warnings, [])
  assert.deepEqual(trusted.items.map(item => [item.id, item.source]), [['demo', 'project']])
  // A folder the user never approved keeps its definitions out of the list.
  const other = join(host.home, 'other')
  mkdirSync(join(other, '.anbot', 'workflows'), { recursive: true })
  writeFileSync(join(other, '.anbot', 'workflows', 'hidden.wf.js'), formatDefinition({ name: 'Hidden', script: 'return 2' }))
  const hidden = host.rt.workflowDefinitionsView(other)
  assert.equal(hidden.items.some(item => item.id === 'hidden'), false)
  assert.equal(hidden.warnings[0].reason, 'untrusted')
})
