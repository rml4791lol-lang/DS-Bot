import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { LOST_CHAT_MESSAGE } from '../src/host/threads.js'
import { fakeContext } from './fake-ctx.js'

// A Bot's own chat whose stored log DSH cannot open must not lock the Bot out: the send
// fails as SESSION_RESET, the damaged part is set aside whole — archived and listed as an
// earlier part, never deleted — and the next message goes on in a fresh part.

const TEAM = {
  version: 1,
  // The user chats with Engineer directly in these tests (ADR-018: Main Bots only).
  mainBotIds: ['chief', 'eng'],
  revision: 1,
  bots: {
    chief: { id: 'chief', name: 'Chief', role: 'Boss', sessionId: 'chief', createdAt: 1 },
    eng: { id: 'eng', name: 'Engineer', role: 'Dev', sessionId: 'eng-1', createdAt: 2 },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

const corruptError = sessionId => Object.assign(
  new Error(`resume failed for session "${sessionId}": SessionQueryError: stored session "${sessionId}" is corrupt: stored log is corrupt: SessionFormatError: tool/result is outside an open turn (raw log: ~/.ds-bot/sessions/x/session.v4.jsonl.zstd)`),
  { code: 'gateway/internal' },
)

async function start(t, seed = TEAM, { schedule, onArchive, prompt: promptImpl } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-recover-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(seed))
  const ctx = fakeContext({ services: schedule === undefined ? {} : { schedule } })
  const broken = new Set(['eng-1', 'grp-1'])
  const agents = new Map()
  const created = []
  const archived = []
  const prompts = []
  const makeAgent = (sessionId) => {
    const events = []
    agents.set(sessionId, {
      id: sessionId,
      status: 'idle',
      session: {
        id: sessionId,
        header: { cwd: home },
        requestHeader: () => undefined,
        deriveMessages: () => [],
        append(type, data, opts) {
          const event = { type, seq: events.length, time: Date.now(), data, ...opts }
          events.push(event)
          return event
        },
        snapshotEvents: () => [...events],
      },
      events,
      inbox: { nextStep: [], nextTurn: [], remove: () => false },
      followup: message => { events.push({ type: 'user/message', seq: events.length, data: { content: message.content, source: message.source } }) },
      steer: message => { events.push({ type: 'user/message', seq: events.length, data: { content: message.content, source: message.source } }) },
      injected: [],
      inject: message => { agents.get(sessionId).injected.push(message); events.push({ type: 'user/message', seq: events.length, data: { content: message.content, source: message.source } }) },
      cancel: () => {},
      async whenIdle() {},
      async runMaintenance(fn) { return fn(AbortSignal.timeout(10_000)) },
      ctx: { tools: { register: () => () => {} }, effect: () => {}, on: () => () => {} },
    })
    return agents.get(sessionId)
  }
  makeAgent('chief')
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: () => undefined,
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async (id, options) => {
        await onArchive?.(String(id), options)
        archived.push(String(id))
      },
    },
    sessionController: {
      create: async () => {
        const sessionId = `fresh-${created.length + 1}`
        created.push(sessionId)
        return { sessionId }
      },
      resolveAgent: async sessionId => {
        if (broken.has(sessionId)) throw corruptError(sessionId)
        return { agent: agents.get(sessionId) ?? makeAgent(sessionId) }
      },
      selectModel: async () => {},
      prompt: async (request) => {
        if (promptImpl !== undefined) return promptImpl(request, { broken, corruptError })
        if (broken.has(request.sessionId)) throw corruptError(request.sessionId)
        prompts.push({ sessionId: request.sessionId, content: request.content })
        return { accepted: true }
      },
      page: async ({ address }) => {
        if (broken.has(address.sessionId)) throw Object.assign(new Error(`session "${address.sessionId}": stored log is corrupt`), { code: 'session/corrupt' })
        return { records: [], hasMore: false }
      },
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => true, messageProjections: [] },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  await rt.load()
  t.after(async () => {
    await ctx.dispose()
    removeHome(home)
  })
  const call = async (endpoint, payload = {}) => (await route.fetch(new Request('http://localhost/api/bot', {
    method: 'POST',
    body: JSON.stringify({ endpoint, payload }),
  }))).json()
  return { ctx, rt, call, created, archived, prompts, agents }
}

test('a damaged chat Session fails the send as SESSION_RESET, is set aside as an earlier part, and the next message goes on', async (t) => {
  const { rt, call, created, archived, prompts, agents } = await start(t)

  const first = await call('send', { sessionId: 'eng', text: 'Hello there' })
  assert.equal(first.ok, false, 'the send into the damaged Session fails')
  assert.equal(first.error.code, 'SESSION_RESET')
  assert.match(first.error.message, /new conversation/i)

  // The damaged part stops being the Bot's current one but stays in its history, and
  // its log is archived, never deleted.
  assert.notEqual(rt.chatOf('eng'), 'eng-1')
  assert.equal(rt.chatOf('eng'), created.at(-1))
  const bot = rt.botOf('eng')
  assert.deepEqual((bot.segments ?? []).map(segment => [segment.sessionId, segment.fallback]), [['eng-1', 'corrupt']])
  assert.deepEqual(archived, ['eng-1'])

  // The fresh part carries the notice the chat shows and the Bot reads.
  const fresh = agents.get(bot.sessionId)
  const notice = fresh?.events.find(event => event.type === 'user/message' && event.data?.source?.role === 'reset')
  assert.ok(notice, 'the fresh conversation carries a notice about the damaged log')
  assert.match(notice.data.content.map(block => block.text ?? '').join(''), /damaged/i)

  // The next message goes on in the fresh part, without a reset this time.
  const next = await call('send', { sessionId: 'eng', text: 'Again' })
  assert.equal(next.ok, true)
  assert.equal(prompts.at(-1).sessionId, bot.sessionId)

  // The earlier part stays listed and reads as lost instead of failing to load.
  const page = await call('earlier', { sessionId: bot.sessionId })
  assert.equal(page.ok, true)
  assert.equal(page.value.items.some(item => item.kind === 'lost'), true)
})

test('a message from another Bot into the damaged chat fails as SESSION_RESET and the chat recovers the same way', async (t) => {
  const { rt, created, archived } = await start(t)
  await assert.rejects(
    () => rt.deliver({ fromId: 'chief', toId: 'eng', role: 'request', text: 'Please work on it' }),
    error => error?.code === 'SESSION_RESET',
  )
  assert.equal(rt.chatOf('eng'), created.at(-1))
  assert.deepEqual(archived, ['eng-1'])
})

test('a damaged group Session is left to its group, which recovers it on its own', async (t) => {
  const seed = {
    ...TEAM,
    bots: { ...TEAM.bots, eng: { ...TEAM.bots.eng, sessionId: 'eng-1' } },
    rooms: { r1: { id: 'r1', name: 'Ops', members: ['eng'], admin: 'eng', mode: 'admin', named: true, sessions: { eng: 'grp-1' } } },
  }
  const { rt, archived } = await start(t, seed)
  await assert.rejects(
    () => rt.deliver({ fromId: 'chief', toId: 'eng', sessionId: 'grp-1', role: 'room', roomId: 'r1', text: 'x' }),
    error => error?.code !== 'SESSION_RESET',
  )
  assert.equal(rt.roomOf('r1').sessions.eng, 'grp-1', 'the group keeps its own recovery')
  assert.equal(rt.chatOf('eng'), 'eng-1', 'the Bot\'s own chat is untouched')
  assert.equal(archived.includes('eng-1'), false)
})

// A schedule service like DSH's: tasks deliver to one Session, and stopping that
// Session deletes the tasks aimed at it (the archive below does that, as DSH does).
function scheduleService(records) {
  const tasks = new Map(records.map(record => [record.id, { ...record }]))
  const state = { refuseEdit: false }
  return {
    tasks,
    state,
    async catalog() { return [...tasks.values()].map(task => ({ ...task })) },
    async edit({ id, patch }) {
      if (state.refuseEdit) throw new Error('schedule service refused the change')
      const task = tasks.get(id)
      if (task === undefined) throw new Error('schedule_not_found')
      Object.assign(task, patch)
      return { ...task }
    },
    async delete({ id }) { tasks.delete(id) },
  }
}

const archivedAfter = (schedule, archived) => async (id, options) => {
  // DSH's session-stop removes the tasks a stopped Session still holds.
  if (options?.stopActivity === true) {
    for (const [taskId, task] of schedule.tasks) {
      if (task.target?.sessionId === id) schedule.tasks.delete(taskId)
    }
  }
  await archived.push(String(id))
}

test('recovery moves the chat\'s scheduled tasks to the fresh part before the damaged one is archived', async (t) => {
  const schedule = scheduleService([{ id: 's1', title: 'Standup', prompt: 'Daily standup', status: 'active', target: { kind: 'session', sessionId: 'eng-1' } }])
  const archived = []
  const { rt, call } = await start(t, TEAM, { schedule, onArchive: archivedAfter(schedule, archived) })

  const sent = await call('send', { sessionId: 'eng', text: 'Hello' })
  assert.equal(sent.ok, false)
  assert.equal(sent.error.code, 'SESSION_RESET')
  const fresh = rt.chatOf('eng')
  assert.notEqual(fresh, 'eng-1')
  assert.equal(schedule.tasks.get('s1')?.target?.sessionId, fresh, 'the reminder follows the chat to its fresh part')
  assert.equal(schedule.tasks.has('s1'), true, 'the reminder is not lost')
  assert.ok(archived.includes('eng-1'))
})

test('when the tasks cannot be moved the damaged part is kept for a later retry instead of archived', async (t) => {
  const schedule = scheduleService([{ id: 's1', title: 'Standup', prompt: 'Daily standup', status: 'active', target: { kind: 'session', sessionId: 'eng-1' } }])
  schedule.state.refuseEdit = true
  const archived = []
  const { rt, call } = await start(t, TEAM, { schedule, onArchive: archivedAfter(schedule, archived) })

  const sent = await call('send', { sessionId: 'eng', text: 'Hello' })
  assert.equal(sent.ok, false)
  assert.equal(sent.error.code, 'SESSION_RESET')
  const fresh = rt.chatOf('eng')
  assert.notEqual(fresh, 'eng-1', 'the chat still goes on in a fresh part')
  assert.equal(archived.includes('eng-1'), false, 'the damaged part is not archived while it holds the reminder')
  assert.equal(schedule.tasks.get('s1')?.target?.sessionId, 'eng-1', 'the reminder is still there, untouched')
  assert.ok((rt.state.retiredParts ?? []).some(entry => entry?.sessionId === 'eng-1'), 'the damaged part is listed for a retry')

  // The next pass moves the reminder and only then archives.
  schedule.state.refuseEdit = false
  await rt.retireParts()
  assert.equal(schedule.tasks.get('s1')?.target?.sessionId, fresh)
  assert.ok(archived.includes('eng-1'))
})

test('text that only says "corrupt" is not a damaged log: the chat keeps its Session and shows the original error', async (t) => {
  const refused = Object.assign(new Error('400 Your request could not be parsed: the JSON body is corrupt (request_id abc)'), { code: 'BAD_REQUEST' })
  const { rt, call, archived } = await start(t, TEAM, {
    prompt: async () => { throw refused },
  })
  const sent = await call('send', { sessionId: 'eng', text: 'Hello' })
  assert.equal(sent.ok, false)
  assert.notEqual(sent.error.code, 'SESSION_RESET')
  assert.match(sent.error.message, /JSON body is corrupt/)
  assert.equal(rt.chatOf('eng'), 'eng-1', 'the chat keeps its Session')
  assert.deepEqual((rt.botOf('eng').segments ?? []), [], 'nothing is set aside')
  assert.deepEqual(archived, [])
})

test('DSH\'s own corruption identities still recover: the error name, its stable code, and its exact wording', async (t) => {
  const named = Object.assign(new Error('session "eng-1": stored log is corrupt'), { name: 'SessionPersistenceCorruptionError' })
  const coded = Object.assign(new Error('stored session "eng-1" is corrupt: released v2 row has seq gap'), { code: 'SESSION_QUERY_CORRUPT_SESSION' })
  for (const error of [named, coded]) {
    const { rt, call } = await start(t, TEAM, { prompt: async () => { throw error } })
    const sent = await call('send', { sessionId: 'eng', text: 'Hello' })
    assert.equal(sent.ok, false)
    assert.equal(sent.error.code, 'SESSION_RESET', error.name ?? error.code)
    assert.notEqual(rt.chatOf('eng'), 'eng-1')
  }
})

test('two sends into the same damaged chat both read as SESSION_RESET, without internal paths or ids', async (t) => {
  // The first send holds its recovery open after the fresh part exists, so the second
  // arrives while the damaged part is still the chat's and is being set aside.
  let releasePermission
  let enteredPermission
  const held = new Promise((resolve) => { releasePermission = resolve })
  const permissioning = new Promise((resolve) => { enteredPermission = resolve })
  const { rt, call } = await start(t, TEAM)
  const applyPermission = rt.applyPermission
  rt.applyPermission = (...args) => { enteredPermission(); return held.then(() => applyPermission(...args)) }
  const first = call('send', { sessionId: 'eng', text: 'One' })
  await permissioning
  const second = await call('send', { sessionId: 'eng', text: 'Two' })
  releasePermission()
  const firstResult = await first
  for (const result of [firstResult, second]) {
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'SESSION_RESET')
    const text = result.error.message
    assert.doesNotMatch(text, /~\//, 'no home path')
    assert.doesNotMatch(text, /session\.v4|eng-1|SessionFormatError|SessionQueryError/, 'no internal ids or names')
  }
})

test('a delivery aimed at the part that was already set aside reads as SESSION_RESET, not the raw failure', async (t) => {
  const { rt, call } = await start(t, TEAM)
  const sent = await call('send', { sessionId: 'eng', text: 'Hello' })
  assert.equal(sent.ok, false)
  assert.equal(sent.error.code, 'SESSION_RESET')
  assert.notEqual(rt.chatOf('eng'), 'eng-1')

  // A caller that still holds the old Session (a retried delivery, or a Bot message)
  // must be told the part is set aside rather than get the raw corruption error.
  const setAside = await rt.recoverLostChat('eng-1', corruptError('eng-1'))
  assert.equal(setAside, true)
})

test('a failed reminder move asks the store to retire the part right away', async (t) => {
  const schedule = scheduleService([{ id: 's1', title: 'Standup', prompt: 'Daily standup', status: 'active', target: { kind: 'session', sessionId: 'eng-1' } }])
  schedule.state.refuseEdit = true
  const { rt, call } = await start(t, TEAM, { schedule })
  const retire = rt.retireParts
  let calls = 0
  rt.retireParts = (...args) => { calls += 1; return retire(...args) }

  await call('send', { sessionId: 'eng', text: 'Hello' })
  assert.ok(calls > 0, 'the part is retried without waiting for a restart or reload')
  assert.ok((rt.state.retiredParts ?? []).some(entry => entry?.sessionId === 'eng-1'), 'the failed retry leaves the part listed')
})

test('a pending question card follows the chat into the fresh part and can still be answered', async (t) => {
  const seed = {
    ...TEAM,
    questions: { 'eng-1': { id: 'q1', question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }], callId: 'call-1', time: 1 } },
  }
  const { rt, call, agents } = await start(t, seed)
  const sent = await call('send', { sessionId: 'eng', text: 'Hello' })
  assert.equal(sent.ok, false)
  const fresh = rt.chatOf('eng')
  assert.notEqual(fresh, 'eng-1')
  assert.equal(rt.state.questions['eng-1'], undefined, 'the card left the damaged part')
  assert.equal(rt.state.questions[fresh]?.id, 'q1', 'the card waits in the fresh part')

  const answered = await call('answer-question', { sessionId: 'eng', questionId: 'q1', answer: { selected: ['Yes'] } })
  assert.equal(answered.ok, true, 'the card can still be answered')
  const replied = agents.get(fresh)?.events.some(event => event.data?.source?.kind === 'user-question-reply')
  assert.equal(replied, true)
})

test('the lost-chat notice reaches a Chinese interface in Chinese, and the SESSION_RESET label is neutral', async () => {
  const { DICTIONARY, hostText, installLocale } = await import('../src/client/i18n.js')
  installLocale(fakeLocale('zh'))
  const shown = hostText(LOST_CHAT_MESSAGE)
  assert.notEqual(shown, LOST_CHAT_MESSAGE)
  assert.match(shown, /[一-鿿]/)
  const label = 'Its conversation could not open, so it starts a new one next time'
  for (const locale of ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de']) {
    assert.equal(typeof DICTIONARY[locale][label], 'string', `${locale} has the SESSION_RESET label`)
  }
  assert.equal(Object.hasOwn(DICTIONARY.zh, 'Its group conversation could not open, so it starts a new one next time'), false, 'the old group wording is gone')
})

// The language service as DSH presents it, small enough for a host test.
function fakeLocale(active) {
  const dicts = new Map()
  const listeners = new Set()
  const catalog = [{ id: 'zh', label: '中文', fallback: 'en' }, { id: 'en', label: 'English' }]
  const publish = () => { for (const listener of listeners) listener() }
  return {
    setActive: (next) => { active = next; publish() },
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    addLanguage: (definition) => { catalog.push(definition); publish(); return () => {} },
    register: (namespace, locale, dict) => {
      if (!dicts.has(namespace)) dicts.set(namespace, new Map())
      dicts.get(namespace).set(String(locale).toLowerCase(), dict)
      publish()
      return () => {}
    },
    bind: namespace => (key, params) => {
      const text = (active !== 'en' ? dicts.get(namespace)?.get(active.toLowerCase())?.[key] : undefined) ?? key
      return params ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text
    },
    getLocale: () => ({ active, locales: catalog }),
  }
}
