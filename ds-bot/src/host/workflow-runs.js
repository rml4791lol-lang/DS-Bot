// Workflow runs: a Bot starts a DSH workflow through DSH's `workflow` tool. The tool runs the
// script as a background job and writes the run into the Session log (`tool-workflow/*`);
// that log stays the record of what happened. This module decides whether a start may go
// ahead, keeps the team's small index of runs, and reads one back for the client.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { evidenceFromEvents } from './task-evidence.js'
import { listDefinitions, listProjectDefinitions, readDefinition, removeDefinition, saveDefinition } from './workflow-definitions.js'

export const WORKFLOW_TOOL = 'workflow'
const KEPT_RUNS = 200
const KEPT_LOG = 30
const KEPT_LIVE = 12
const KEPT_LIST = 50
const KEPT_PATHS = 100
const SCRIPT_MAX = 200_000
const APPROVED_MS = 60_000
const LIVE_JOBS = new Set(['running', 'stopping'])
const OUTCOME = { completed: 'completed', cancelled: 'cancelled', error: 'failed' }
const ATTENTION = new Set(['failed', 'interrupted'])
const RECORD_EVENTS = new Set(['tool-workflow/run-start', 'tool-workflow/agent-start', 'tool-workflow/agent-end', 'tool-workflow/run-end'])
const NOT_IN_BACKGROUND = 'In Anbot a workflow runs in the background so the chat stays free. Call workflow again with run_in_background: true.'
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'

const sessionOf = agent => agent?.session?.id ?? agent?.id
const text = value => typeof value === 'string' && value.trim() !== '' ? value : undefined
const atOf = (event, fallback) => (Number.isFinite(event?.time) ? event.time : fallback)
const titlesOf = meta => (Array.isArray(meta?.phases) ? meta.phases : [])
  .map(phase => text(phase?.title)).filter(title => title !== undefined)
const detailsOf = meta => new Map((Array.isArray(meta?.phases) ? meta.phases : [])
  .filter(phase => text(phase?.title) !== undefined && text(phase?.detail) !== undefined).map(phase => [phase.title, phase.detail]))
const tokensOf = usage => ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
  .reduce((sum, key) => sum + (Number.isFinite(usage?.[key]) ? usage[key] : 0), 0)
// The meta a saved definition starts a run with.
const metaOfDefinition = def => ({
  name: def.name,
  description: text(def.description) ?? def.name,
  ...(text(def.whenToUse) === undefined ? {} : { whenToUse: text(def.whenToUse) }),
  ...(def.phases.length > 0 ? { phases: def.phases } : {}),
})

// What one run looks like to the client, as plain data: a column per phase, in the order
// the script declared them and then the order they were first seen, the members under
// each, and how far the run has come. `entry` is the kept index row, `record` the live one.
export function runView(entry, record, now = Date.now()) {
  const members = [...record.members.values()].sort((a, b) => a.seq - b.seq)
  const running = entry.status === 'running'
  const stopped = entry.status === 'interrupted' || entry.status === 'cancelled'
  const name = entry.name ?? 'workflow'
  const titles = [...(entry.phases ?? [])]
  for (const member of members) {
    if (member.phase !== undefined && !titles.includes(member.phase)) titles.push(member.phase)
  }
  // A script that names no phase still has one column: the run itself.
  const columns = titles.length > 0 ? titles : (members.length > 0 ? [name] : [])
  const columnOf = member => titles.length > 0 ? member.phase : name
  const lastStarted = members.findLast(member => member.phase !== undefined)?.phase
  const current = running
    ? (record.phase !== undefined && columns.includes(record.phase) ? record.phase
      : (lastStarted ?? record.lastEntered ?? (columns.length === 1 ? columns[0] : null)))
    : null
  const brokeOff = new Set()
  for (const member of members) {
    if (stopped && member.outcome === undefined && member.phase !== undefined) brokeOff.add(member.phase)
  }
  if (stopped && record.lastEntered !== undefined) brokeOff.add(record.lastEntered)
  const phases = columns.map((title) => {
    const own = members.filter(member => columnOf(member) === title)
    const settled = own.filter(member => member.outcome !== undefined)
    const failed = settled.filter(member => member.outcome === 'failed')
    const entered = record.enteredAt.has(title) || own.length > 0
    // A pipeline moves an item on the moment it is done, so phases can overlap: one is
    // current while an earlier one still has a member going.
    const going = own.some(member => member.outcome === undefined)
    let state = 'pending'
    if (failed.length > 0) state = 'failed'
    else if (running && (title === current || going)) state = 'active'
    else if (stopped && brokeOff.has(title)) state = 'interrupted'
    else if (entered) state = 'done'
    return {
      title, state, started: own.length, settled: settled.length, failed: failed.length,
      ...(record.details.has(title) ? { detail: record.details.get(title) } : {}),
      ...(record.enteredAt.has(title) ? { at: record.enteredAt.get(title) } : {}),
      members: own.map(member => ({
        seq: member.seq, label: member.label, childId: member.childId, ...(member.phase === undefined ? {} : { phase: member.phase }),
        state: member.outcome ?? (running ? 'running' : 'interrupted'),
        ...(member.at === undefined ? {} : { at: member.at }),
        ...(member.endedAt === undefined ? {} : { endedAt: member.endedAt, ms: Math.max(0, member.endedAt - (member.at ?? member.endedAt)) }),
        ...(member.tokens === undefined ? {} : { tokens: member.tokens }),
        ...(member.paths === undefined ? {} : { paths: member.paths }),
      })),
    }
  })
  const started = entry.at ?? now
  return {
    phases,
    phase: current === null ? null : { index: columns.indexOf(current), total: columns.length },
    agents: { started: members.length, settled: members.filter(member => member.outcome !== undefined).length, failed: members.filter(member => member.outcome === 'failed').length },
    ms: Math.max(0, (running ? now : (entry.endedAt ?? now)) - started),
  }
}

export function install(rt) {
  const { ctx, state } = rt
  // The live half of a run this process watches. The engine keeps phase changes and log
  // lines in memory only, so after a restart a run has its members and outcome and no more.
  // `whole` is set once the record holds the run from its start, watched or read back.
  const records = new Map()
  const metas = new Map()
  // Starts the user asked for from the interface, kept by the call that will carry them: a
  // call the model makes has another id, so it can never spend one. Each entry drops its own
  // timer, and a timer only drops the entry it was set for.
  const approved = new Map()
  const expected = new Map()
  let saving
  const definitionsDir = () => (typeof rt.home === 'string' ? join(rt.home, 'workflows') : undefined)
  const keyOf = (sessionId, callId) => JSON.stringify([sessionId, callId])
  const keepFor = (map, key, value) => {
    const previous = map.get(key)
    if (previous !== undefined) clearTimeout(previous.timer)
    map.set(key, value)
    value.timer = setTimeout(() => { if (map.get(key) === value) map.delete(key) }, APPROVED_MS)
    value.timer.unref?.()
  }
  const approveStart = (sessionId, callId, definitionId) => {
    const value = { definitionId }
    keepFor(approved, keyOf(sessionId, callId), value)
    return value
  }
  const drop = (value) => {
    for (const map of [approved, expected]) {
      for (const [key, kept] of map) {
        if (kept !== value) continue
        clearTimeout(value.timer)
        map.delete(key)
      }
    }
  }

  const recordOf = (entry) => {
    let record = records.get(entry.id)
    if (record === undefined) {
      record = { members: new Map(), enteredAt: new Map(), details: new Map(), phase: undefined, lastEntered: undefined, log: [], whole: false, script: undefined, args: undefined, meta: undefined, ended: undefined }
      records.set(entry.id, record)
    }
    return record
  }
  const runs = () => (state.workflow?.runs ?? [])
  const byId = runId => runs().find(entry => entry.id === runId)
  // Runs outside the index that were looked at, in memory only (view()).
  const lookedAt = new Map()
  const entryOf = runId => byId(runId) ?? lookedAt.get(runId)
  const warn = (error) => rt.warn('ds-bot: workflow runs were not saved: %s', error)
  // Runs change twice (start, end), and members land in between: one write covers a burst.
  // A read-only host keeps what it sees in memory and writes nothing.
  const persist = () => {
    if (rt.readOnly?.() !== undefined) return
    clearTimeout(saving)
    saving = setTimeout(() => {
      saving = undefined
      void rt.load().then(() => rt.save()).catch(warn)
    }, 80)
  }
  // What the script declared about itself, for the lists that do not read the Session.
  const describe = (entry, meta) => {
    if (meta === null || typeof meta !== 'object') return
    entry.name ??= text(meta.name) ?? 'workflow'
    entry.description ??= text(meta.description)
    entry.whenToUse ??= text(meta.whenToUse)
    if (!(entry.phases?.length > 0)) entry.phases = titlesOf(meta)
    const record = recordOf(entry)
    if (!record.details.size) record.details = detailsOf(meta)
  }
  const open = (fields, meta) => {
    const entry = { status: 'running', by: 'model', ...fields }
    describe(entry, meta)
    const list = (state.workflow ??= { runs: [] }).runs
    list.unshift(entry)
    if (list.length > KEPT_RUNS) list.length = KEPT_RUNS
    persist()
    return entry
  }
  // A run ends exactly once. The engine ends a script that went to its end after a subagent
  // failed just like any other, but that run needs a look: the design counts any failed
  // member as "needs a look". What stopped it earlier on purpose (a restart, a part that
  // moved on, the user) is the truer reason than the cancellation the engine reports after.
  const finalStatus = (record, stopReason) => (stopReason === 'completed' && [...record.members.values()].some(member => member.outcome === 'failed')
    ? 'failed'
    : OUTCOME[stopReason] ?? 'failed')
  const settle = (entry, status, at, reason) => {
    if (entry.status !== 'running') return
    entry.status = status
    entry.endedAt = at
    if (reason !== undefined) entry.reason = reason
    entry.agents = recordOf(entry).members.size
    // A run only being looked at (older than the index) is settled in memory alone.
    const keep = () => { if (runs().includes(entry)) persist() }
    keep()
    void tokensOfRun(entry).then((tokens) => {
      if (tokens === null) return
      entry.tokens = tokens
      keep()
    }, () => {})
  }
  const interrupt = (entry, reason) => {
    const record = recordOf(entry)
    // The phase the run was in is kept, so it can be shown as the one that broke off.
    record.lastEntered ??= [...record.members.values()].findLast(member => member.phase !== undefined)?.phase
    settle(entry, 'interrupted', Date.now(), reason)
  }

  // Where a Session may start a workflow: a Bot's own chat, or a background task that is
  // not in a group. A group round waits on its members, so a run there would hold it. Every
  // task Session is among its Bot's chat owners too (store.js), so the room tells them apart.
  const owned = sessionId => sessionId !== undefined && (rt.selfOf?.(sessionId) !== undefined || rt.chatOwners.has(sessionId) || rt.taskOwners?.has(sessionId) === true)
  const ownerOf = sessionId => rt.selfOf?.(sessionId) ?? rt.chatOwners.get(sessionId) ?? rt.taskOwners?.get(sessionId)?.botId
  const startable = sessionId => sessionId !== undefined
    && (rt.chatOwners.has(sessionId) || rt.taskOwners?.has(sessionId) === true)
    && rt.taskOwners?.get(sessionId)?.roomId === undefined
  // A workflow's own children are subagents of a Bot, and so is anything they spawn: none
  // of them starts a workflow, however deep the subagent settings let them nest.
  const underBot = async (agent) => {
    const seen = new Set()
    let current = agent
    while (current != null && seen.size < 16) {
      const id = sessionOf(current)
      const header = current.session?.header
      if (id === undefined || seen.has(id)) break
      seen.add(id)
      if (header?.origin !== 'subagent') break
      if (owned(header.parentSession)) return true
      current = await Promise.resolve(rt.resolveAgent?.(header.parentSession)).catch(() => undefined)
    }
    return false
  }

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name !== WORKFLOW_TOOL) return next()
    const sessionId = sessionOf(exec.agent)
    if (await underBot(exec.agent)) return { kind: 'deny', reason: NESTED }
    if (!owned(sessionId)) return next()
    const decision = await next()
    if (decision !== undefined && decision?.kind !== 'allow') return decision
    if (!startable(sessionId)) return { kind: 'deny', reason: IN_GROUP }
    if (exec.arguments?.run_in_background !== true) return { kind: 'deny', reason: NOT_IN_BACKGROUND }
    const key = keyOf(sessionId, exec.callId)
    const askedFor = approved.get(key)
    if (askedFor !== undefined) {
      approved.delete(key)
      keepFor(expected, key, askedFor)
      return { kind: 'allow' }
    }
    // A start the model asks for waits for the user in every Bot, whatever its permission:
    // the design has a run confirmed before it starts. A start the user asked for from the
    // interface was approved above, by its own call.
    return { kind: 'ask', reason: `Start the workflow "${text(exec.arguments?.meta?.name) ?? 'workflow'}"` }
  })

  ctx.on('tools/result', (exec, result) => {
    if (exec.name !== WORKFLOW_TOOL || result?.isError !== false) return
    const sessionId = sessionOf(exec.agent)
    const botId = ownerOf(sessionId)
    const runId = text(result.value?.runId)
    if (botId === undefined || runId === undefined || !startable(sessionId)) return
    // The run is in the log before the tool returns, so the row is usually already there.
    const entry = byId(runId) ?? open({ id: runId, botId, sessionId, at: Date.now() })
    describe(entry, exec.arguments?.meta)
    const key = keyOf(sessionId, exec.callId)
    const askedFor = expected.get(key)
    entry.jobId = text(result.value.jobId)
    entry.callId = typeof exec.callId === 'string' ? exec.callId : undefined
    if (askedFor !== undefined) {
      drop(askedFor)
      entry.by = 'user'
      if (askedFor.definitionId !== undefined) entry.definitionId = askedFor.definitionId
    }
    const record = recordOf(entry)
    record.script = typeof exec.arguments?.script === 'string' ? exec.arguments.script : undefined
    record.args = exec.arguments?.args
    record.meta = exec.arguments?.meta
    metas.delete(runId)
    persist()
  })

  const memberStart = (record, data, at) => {
    const phase = text(data.phase)
    // A member seen again (a forced read-back) keeps what was already read of its Session.
    const previous = record.members.get(data.seq)
    const facts = {}
    for (const key of ['tokens', 'paths', 'read']) if (previous?.[key] !== undefined) facts[key] = previous[key]
    record.members.set(data.seq, { seq: data.seq, label: text(data.label) ?? '', childId: data.childId, ...(phase === undefined ? {} : { phase }), at, ...facts })
    if (phase !== undefined) {
      if (!record.enteredAt.has(phase)) record.enteredAt.set(phase, at)
      record.lastEntered = phase
    }
  }
  const memberEnd = (record, data, at) => {
    const member = record.members.get(data.seq)
    if (member === undefined) return undefined
    member.outcome = data.outcome
    member.endedAt = at
    return member
  }

  // The run's own events, as DSH's workflow tool writes them into the Session log.
  ctx.on('session/event', (session, event) => {
    if (!RECORD_EVENTS.has(event?.type)) return
    const data = event.data ?? {}
    const runId = text(data.runId)
    if (runId === undefined) return
    let entry = byId(runId)
    if (entry === undefined) {
      if (event.type !== 'tool-workflow/run-start') return
      const sessionId = session?.id
      const botId = ownerOf(sessionId)
      if (botId === undefined) return
      entry = open({ id: runId, botId, sessionId, at: atOf(event, Date.now()) }, metas.get(runId))
    }
    const record = recordOf(entry)
    const at = atOf(event, Date.now())
    if (event.type === 'tool-workflow/run-start') {
      // Watched from its first event, so nothing needs reading back.
      record.whole = true
    } else if (event.type === 'tool-workflow/agent-start') {
      memberStart(record, data, at)
    } else if (event.type === 'tool-workflow/agent-end') {
      const member = memberEnd(record, data, at)
      if (member !== undefined) void memberFacts(entry, member)
    } else {
      settle(entry, finalStatus(record, data.stopReason), at)
    }
  })

  // The three below are narration only the live engine emits; they reach this context
  // unless a preset keeps its events to itself, and nothing depends on them.
  ctx.on?.('workflow/start', (info) => {
    if (typeof info?.id !== 'string') return
    metas.set(info.id, info.meta)
    setTimeout(() => { if (metas.get(info.id) === info.meta) metas.delete(info.id) }, APPROVED_MS).unref?.()
  })
  ctx.on?.('workflow/phase', (info, title) => {
    const record = records.get(info?.id)
    if (record === undefined || typeof title !== 'string') return
    record.phase = title
    if (!record.enteredAt.has(title)) record.enteredAt.set(title, Date.now())
    record.lastEntered = title
  })
  ctx.on?.('workflow/log', (info, message) => {
    const record = records.get(info?.id)
    if (record === undefined || typeof message !== 'string') return
    record.log.push({ at: Date.now(), text: message.slice(0, 500) })
    if (record.log.length > KEPT_LOG) record.log.splice(0, record.log.length - KEPT_LOG)
  })

  // A Session is archived with its work stopped (a part that moves on, a Bot that is
  // deleted): the jobs it owns go with it, so a run still going there broke off.
  ctx.on('workspace/session-stop', ({ sessionId }) => {
    if (sessionId === undefined) return
    for (const entry of runs()) {
      if (entry.status === 'running' && entry.sessionId === sessionId) interrupt(entry, 'part-moved')
    }
  })

  const eventsOf = async (sessionId) => {
    const query = ctx.get?.('sessionQuery')
    if (typeof query?.observeSession === 'function') {
      const observation = await query.observeSession(sessionId, { projectionMode: 'none' })
      try { return [...(observation.events ?? [])] } finally { observation[Symbol.dispose]?.() }
    }
    const session = ctx.get?.('sessions')?.get?.(sessionId)
    return typeof session?.snapshotEvents === 'function' ? (session.snapshotEvents() ?? []) : []
  }
  const usageOf = async (sessionId) => {
    const query = ctx.get?.('sessionQuery')
    if (typeof query?.observeSession === 'function') {
      const observation = await query.observeSession(sessionId, { projectionMode: 'all' })
      try { return observation.projections?.values?.tokenUsage } finally { observation[Symbol.dispose]?.() }
    }
    const session = ctx.get?.('sessions')?.get?.(sessionId)
    return session === undefined ? undefined : ctx.get?.('sessionProjections')?.snapshot?.(session, new Set(['tokenUsage']))?.values?.tokenUsage
  }
  // What one member cost and left behind, read from its own Session. The engine has no
  // run-level metering, so a run's tokens are the sum over its members. A member still
  // going is read again on each look; a settled one is read once.
  async function memberFacts(entry, member) {
    if (member.childId === undefined) return
    const settled = member.outcome !== undefined
    if (settled && member.read === true) return
    try {
      const usage = await usageOf(member.childId)
      if (usage !== undefined) member.tokens = tokensOf(usage)
      if (!settled) return
      const events = await eventsOf(member.childId)
      const paths = new Set()
      for (const item of evidenceFromEvents({ sessionId: member.childId, events })) {
        for (const path of item.diff?.paths ?? []) paths.add(path)
        if (typeof item.artifact?.path === 'string') paths.add(item.artifact.path)
      }
      if (paths.size > 0) member.paths = [...paths].sort().slice(0, KEPT_PATHS)
      member.read = true
    } catch (error) {
      rt.warn('ds-bot: the work of a workflow member of %s could not be read: %s', entry.id, error)
    }
  }
  async function tokensOfRun(entry) {
    let total = 0
    let seen = false
    for (const member of recordOf(entry).members.values()) {
      if (member.childId === undefined) continue
      if (member.tokens === undefined || member.outcome === undefined) await memberFacts(entry, member)
      if (member.tokens === undefined) continue
      total += member.tokens
      seen = true
    }
    return seen ? total : null
  }

  // The script and its input are not kept in state.json. They are read back from the call
  // that started the run: the nearest workflow call recorded before the run began. Another
  // run's start in between means that call was its own.
  async function callOf(entry, events) {
    const start = events.findIndex(event => event?.type === 'tool-workflow/run-start' && event.data?.runId === entry.id)
    for (let index = (start === -1 ? events.length : start) - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (start !== -1 && event?.type === 'tool-workflow/run-start') return undefined
      if (event?.type !== 'tool/call' || event.data?.name !== WORKFLOW_TOOL) continue
      if (entry.callId !== undefined && event.data.callId !== entry.callId) continue
      try {
        const args = JSON.parse(event.data.arguments ?? '{}')
        entry.callId ??= typeof event.data.callId === 'string' ? event.data.callId : undefined
        return { script: text(args.script), meta: args.meta, args: args.args }
      } catch { return undefined }
    }
    return undefined
  }
  // A run this process did not watch from the start: after a restart, a plugin loaded
  // again in place, or one older than the index. Its own log says what became of it. `force`
  // reads a watched run back too, for the moment the job registry says it is over and the
  // run's last event has not been heard yet.
  async function restore(entry, force = false) {
    const record = recordOf(entry)
    if (record.whole && !force) return
    const events = await eventsOf(entry.sessionId)
    if (record.whole && !force) return
    const base = entry.at ?? Date.now()
    for (const event of events) {
      if (!RECORD_EVENTS.has(event?.type) || event.data?.runId !== entry.id) continue
      const at = atOf(event, base)
      if (event.type === 'tool-workflow/agent-start') memberStart(record, event.data, at)
      else if (event.type === 'tool-workflow/agent-end') memberEnd(record, event.data, at)
      else if (event.type === 'tool-workflow/run-end') record.ended = { status: finalStatus(record, event.data.stopReason), at }
    }
    const call = await callOf(entry, events)
    if (call !== undefined) {
      record.script = call.script
      record.args = call.args
      record.meta = call.meta
      describe(entry, call.meta)
    } else if (entry.definitionId !== undefined) {
      // A run started from the interface wrote no tool/call into the Session log; if it
      // came from a saved definition, read its script back from that file.
      const def = readDefinition(definitionsDir(), entry.definitionId)
      if (def !== null) {
        record.script = def.script
        record.args = def.args
        record.meta = metaOfDefinition(def)
        describe(entry, record.meta)
      }
    }
    record.whole = true
    if (record.ended !== undefined) settle(entry, record.ended.status, record.ended.at)
  }

  // The job registry of this process still runs a run's job: the plugin was loaded again
  // while dsh went on. The job is fenced by the Session that owns it, so it is asked for
  // in that Session's name.
  const liveJob = (entry) => {
    if (entry.jobId === undefined) return false
    try {
      const job = ctx.get?.('jobs')?.get?.(entry.jobId, entry.sessionId)
      return job !== undefined && LIVE_JOBS.has(job.status)
    } catch { return false }
  }
  // After a start every run still marked running broke off, unless its job is still live.
  async function reconcile() {
    await rt.load()
    let changed = false
    for (const entry of runs()) {
      if (entry.status !== 'running') continue
      await restore(entry).catch(error => rt.warn('ds-bot: workflow run %s could not be read back: %s', entry.id, error))
      if (entry.status !== 'running') { changed = true; continue }
      if (!liveJob(entry)) { interrupt(entry, 'restarted'); changed = true }
    }
    // A Bot that is gone takes its finished runs with it.
    const kept = runs().filter(entry => entry.status === 'running' || rt.botOf(entry.botId) !== undefined)
    if (kept.length !== runs().length) { state.workflow.runs = kept; changed = true }
    if (changed) {
      clearTimeout(saving)
      saving = undefined
      await rt.save().catch(warn)
    }
  }
  ctx.effect(() => {
    // Once every module is in: the read-back needs the roster and the job registry.
    const timer = setTimeout(() => void reconcile().catch(error => rt.warn('ds-bot: workflow runs were not reconciled: %s', error)), 0)
    timer.unref?.()
    return () => {
      clearTimeout(timer)
      if (saving === undefined) return undefined
      clearTimeout(saving)
      saving = undefined
      return rt.save().catch(warn)
    }
  }, 'ds-bot: workflow runs')

  const summaryOf = (entry, now = Date.now()) => {
    const view = runView(entry, recordOf(entry), now)
    return {
      id: entry.id, botId: entry.botId, sessionId: entry.sessionId, name: entry.name ?? 'workflow', status: entry.status,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }), at: entry.at ?? now, ...(entry.endedAt === undefined ? {} : { endedAt: entry.endedAt }),
      number: view.phase === null ? undefined : view.phase.index + 1, count: view.phases.length, agents: view.agents.started,
      ...(entry.tokens === undefined ? {} : { tokens: entry.tokens }),
    }
  }

  async function stop(runId) {
    const entry = byId(text(runId))
    if (entry === undefined) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
    if (entry.status !== 'running') throw Object.assign(new Error('This workflow run already ended'), { code: 'bot/invalid' })
    const jobs = ctx.get?.('jobs')
    if (entry.jobId === undefined || typeof jobs?.kill !== 'function') {
      throw Object.assign(new Error('This workflow run cannot be stopped here'), { code: 'bot/unavailable' })
    }
    // The job is fenced by the Session that owns it, so it is asked in that Session's name.
    let answer
    try { answer = jobs.kill(entry.jobId, entry.sessionId, 'Stopped by the user') } catch { answer = 'unknown' }
    if (answer === 'requested') return summaryOf(entry)
    // The job was over already, or this process no longer knows it: the log says how it
    // really ended, and a run it does not settle was stopped all the same.
    await restore(entry, true).catch(error => rt.warn('ds-bot: workflow run %s could not be read back: %s', entry.id, error))
    if (entry.status === 'running') settle(entry, 'cancelled', Date.now(), 'stopped')
    return summaryOf(entry)
  }
  function dismiss(runId) {
    const entry = byId(text(runId))
    if (entry === undefined) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
    if (entry.status === 'running') throw Object.assign(new Error('Stop the workflow run before dismissing it'), { code: 'bot/invalid' })
    if (entry.dismissed !== true) { entry.dismissed = true; persist() }
    return summaryOf(entry)
  }
  async function view(runId, { sessionId } = {}) {
    const id = text(runId)
    const known = id === undefined ? undefined : byId(id)
    let entry = known ?? (id === undefined ? undefined : lookedAt.get(id))
    if (entry === undefined && id !== undefined && ownerOf(sessionId) !== undefined) {
      // Older than the index, or started before it existed: its own Session says whose it is.
      // Looking at it adds the run to nothing, so a read-only host can look too; the run is
      // kept in memory only, so a second look sees the same run and not a fresh guess.
      const events = await eventsOf(sessionId)
      // A look that waited on this same log may have kept the run meanwhile.
      entry = entryOf(id)
      if (entry === undefined) {
        const start = events.find(event => event?.type === 'tool-workflow/run-start' && event.data?.runId === id)
        if (start === undefined) return null
        entry = { id, botId: ownerOf(sessionId), sessionId, status: 'running', by: 'model', at: atOf(start, Date.now()) }
        describe(entry, metas.get(id))
        lookedAt.set(id, entry)
        while (lookedAt.size > KEPT_RUNS) {
          const oldest = lookedAt.keys().next().value
          if (oldest === id) break
          lookedAt.delete(oldest)
          records.delete(oldest)
        }
      }
    }
    if (entry === undefined) return null
    const watched = recordOf(entry).whole
    await restore(entry).catch(error => rt.warn('ds-bot: workflow run %s could not be read back: %s', entry.id, error))
    // A run that only the log knows, with no live job behind it, is not going any more.
    if (entry.status === 'running' && (entry !== known || (!watched && !liveJob(entry)))) interrupt(entry, 'restarted')
    const record = recordOf(entry)
    // Tokens and files come from the members' own Sessions, read once per settled member;
    // a member still going is read again on each look.
    const tokens = await tokensOfRun(entry).catch(() => null)
    if (tokens !== null) entry.tokens = tokens
    const shape = runView(entry, record)
    return {
      ...summaryOf(entry),
      ...(entry.description === undefined ? {} : { description: entry.description }),
      ...(entry.whenToUse === undefined ? {} : { whenToUse: entry.whenToUse }),
      ...(entry.definitionId === undefined ? {} : { definitionId: entry.definitionId }),
      ...(entry.dismissed === true ? { dismissed: true } : {}),
      ...(record.script === undefined ? {} : { script: record.script.length > SCRIPT_MAX ? `${record.script.slice(0, SCRIPT_MAX)}\n…` : record.script }),
      ...(record.args === undefined ? {} : { args: record.args }),
      phase: shape.phase, phases: shape.phases, agents: shape.agents, ms: shape.ms,
      log: record.log.slice(-KEPT_LOG),
      artifacts: [...new Set([...record.members.values()].flatMap(member => member.paths ?? []))].sort().slice(0, KEPT_PATHS),
    }
  }

  // The meta the run was started with, when the call that started it is known: it is what
  // a rerun and a saved definition reuse. The phases on screen are not the same thing, since
  // they also hold phases the script never declared.
  const startedMeta = (entry) => {
    const meta = recordOf(entry).meta
    return meta !== null && typeof meta === 'object' && text(meta.name) !== undefined && text(meta.description) !== undefined ? meta : undefined
  }
  const seenPhases = run => (run.phases ?? []).map(phase => ({ title: phase.title, ...(phase.detail === undefined ? {} : { detail: phase.detail }) }))
  const keptPhases = (kept, run) => (kept === undefined ? seenPhases(run) : (Array.isArray(kept.phases) ? kept.phases : []))

  async function saveFromRun({ runId, sessionId, name, description, whenToUse, overwrite } = {}) {
    const run = await view(runId, { sessionId })
    if (run === null) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
    const entry = entryOf(run.id)
    const kept = entry === undefined ? undefined : startedMeta(entry)
    const result = await saveDefinition(definitionsDir(), {
      name: text(name) ?? kept?.name ?? run.name,
      description: typeof description === 'string' ? description : kept?.description ?? run.description,
      whenToUse: typeof whenToUse === 'string' ? whenToUse : kept?.whenToUse ?? run.whenToUse,
      phases: keptPhases(kept, run),
      args: run.args,
      script: run.script,
    }, { overwrite: overwrite === true })
    if (result.saved === true) {
      const entry = entryOf(run.id)
      if (entry !== undefined) {
        entry.definitionId = result.definition.id
        persist()
      }
    }
    return result
  }

  async function runAgain({ runId, sessionId, definitionId, botId, args } = {}) {
    let targetBotId
    let script
    let meta
    let runArgs
    let defId
    const wantedDef = text(definitionId)
    if (wantedDef !== undefined) {
      const def = readDefinition(definitionsDir(), wantedDef)
      if (def === null) throw Object.assign(new Error('Saved workflow not found'), { code: 'bot/not-found' })
      const sourceEntry = text(runId) === undefined ? undefined : byId(text(runId))
      targetBotId = text(botId) ?? sourceEntry?.botId ?? ownerOf(text(sessionId))
      script = def.script
      defId = def.id
      runArgs = args !== undefined ? args : def.args
      meta = metaOfDefinition(def)
    } else {
      // A run is rerun by the Bot that ran it: its script and input belong to that Bot's
      // workspace, so a caller does not choose another Bot for them.
      const run = await view(runId, { sessionId })
      if (run === null) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
      if (typeof run.script !== 'string' || run.script.trim() === '') {
        throw Object.assign(new Error('The script is no longer available'), { code: 'bot/invalid' })
      }
      targetBotId = run.botId
      script = run.script
      defId = run.definitionId
      runArgs = args !== undefined ? args : run.args
      const entry = entryOf(run.id)
      const kept = entry === undefined ? undefined : startedMeta(entry)
      const phases = keptPhases(kept, run)
      meta = kept ?? {
        name: text(run.name) ?? 'workflow',
        description: text(run.description) ?? text(run.name) ?? 'workflow',
        ...(text(run.whenToUse) === undefined ? {} : { whenToUse: text(run.whenToUse) }),
        ...(phases.length > 0 ? { phases } : {}),
      }
    }
    const bot = targetBotId === undefined ? undefined : rt.botOf(targetBotId)
    if (bot === undefined) throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' })
    const targetSessionId = rt.chatOf?.(targetBotId)
    // A Bot on a local agent runs the CLI's own tools; it has no workflow tool to call.
    if (rt.isLocalAgentSession?.(targetSessionId) === true || rt.localAgentOf?.(bot) !== undefined) {
      throw Object.assign(new Error('This Bot runs on a local agent, which has no workflow tool'), { code: 'bot/invalid' })
    }
    const agent = targetSessionId === undefined ? undefined : await rt.resolveAgent?.(targetSessionId)
    if (agent === undefined) {
      throw Object.assign(new Error('This Bot cannot start a workflow right now'), { code: 'bot/unavailable' })
    }
    const tools = ctx.get?.('tools')
    if (typeof tools?.execute !== 'function') {
      throw Object.assign(new Error('Workflow execution is unavailable'), { code: 'bot/unavailable' })
    }
    const callId = ['wf-again', randomUUID()].join('-')
    const permit = approveStart(targetSessionId, callId, defId)
    const payload = { script, meta, ...(runArgs !== undefined ? { args: runArgs } : {}), run_in_background: true }
    const request = {
      calls: [{ type: 'tool-call', id: callId, name: WORKFLOW_TOOL, arguments: JSON.stringify(payload) }],
      signal: new AbortController().signal,
      agent,
    }
    const dispatch = tools.execute.bind(tools)
    let batch
    try {
      batch = await dispatch(request)
    } catch (error) {
      drop(permit)
      throw error
    }
    const outcome = batch?.results?.[0]?.result
    if (outcome === undefined || outcome.isError === true) {
      drop(permit)
      throw Object.assign(new Error(outcome?.error?.message ?? 'Could not start the workflow'), { code: 'bot/invalid' })
    }
    const startedId = text(outcome.value?.runId)
    const started = startedId === undefined ? undefined : byId(startedId)
    if (started !== undefined) {
      started.by = 'user'
      if (defId !== undefined) started.definitionId = defId
      persist()
      return summaryOf(started)
    }
    return {
      id: startedId ?? '', botId: targetBotId, sessionId: targetSessionId,
      name: meta.name, status: 'running', at: Date.now(), count: meta.phases?.length ?? 0, agents: 0,
    }
  }

  const keptRuns = ({ botId } = {}) => runs().filter(entry => rt.botOf(entry.botId) !== undefined && (botId === undefined || entry.botId === botId))
  Object.assign(rt, {
    workflowRunsActive: sessionId => runs().some(entry => entry.status === 'running' && entry.sessionId === sessionId),
    workflowLiveView: () => keptRuns().filter(entry => entry.status === 'running' || (ATTENTION.has(entry.status) && entry.dismissed !== true)).slice(0, KEPT_LIVE).map(entry => summaryOf(entry)),
    workflowRunsView: (options) => keptRuns(options).slice(0, KEPT_LIST).map(entry => summaryOf(entry)),
    workflowRunView: view,
    workflowRunStop: stop,
    workflowRunDismiss: dismiss,
    workflowRunSave: saveFromRun,
    workflowRunAgain: runAgain,
    // Without a folder, the global list as before. With one, the project's definitions
    // join the global ones only once the user has trusted that folder; the answer then
    // also names the folders it did not read. A project file shadows a global one.
    workflowDefinitionsView: (folder) => {
      const global = listDefinitions(definitionsDir())
      if (typeof folder !== 'string' || folder.trim() === '') return global
      if (rt.isTrustedFolder?.(folder) !== true) return { items: global, warnings: [{ folder, reason: 'untrusted' }] }
      const project = listProjectDefinitions(folder, { trusted: true })
      const projectIds = new Set(project.map(def => def.id))
      return { items: [...project, ...global.filter(def => !projectIds.has(def.id))], warnings: [] }
    },
    workflowDefinitionView: id => readDefinition(definitionsDir(), text(id)),
    workflowDefinitionRemove: id => removeDefinition(definitionsDir(), text(id)),
    // The subagents of the runs on record: a stopped chat turn leaves them to their job.
    workflowChildIds: () => new Set([...records.values()].flatMap(record => [...record.members.values()].map(member => member.childId)).filter(childId => typeof childId === 'string')),
    // A start asked for from the interface: the call with that id in that Session runs without asking.
    workflowApproveStart: (sessionId, callId, definitionId) => { approveStart(sessionId, callId, definitionId) },
  })
}
