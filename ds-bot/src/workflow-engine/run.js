// Ported from @deepseek-ai/dsh-workflow-ptc 0.2.2-rc.5 (MIT), src/host.ts; see NOTICE.
// Workflow child ownership and progress over DSH's shared sandboxed PTC executor.
import { SessionId } from '@deepseek-ai/dsh-session'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { assertNever, snapshotJsonValue } from '@deepseek-ai/dsh-util-values'
import { WORKFLOW_GUEST_SOURCE } from './guest-source.js'

// #69 initial values, written back to docs/plans/2026-12-02-workflow-plugins.md §4.
// A question waits this long, then the call is an ordinary result and the run goes on.
export const ANSWER_TIMEOUT_MS = 10 * 60 * 1000
// Each subagent task asks at most this many questions, and each run this many.
export const QUESTIONS_PER_CHILD = 3
export const QUESTIONS_PER_RUN = 20

const GUEST_URL = `data:text/javascript,${encodeURIComponent(WORKFLOW_GUEST_SOURCE)}`
const PROGRAM = `const { runWorkflowGuest } = await import(${JSON.stringify(GUEST_URL)}); return await runWorkflowGuest(workflowHost);`

function object(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('workflow binding requires an object')
  return value
}

function text(value, name) {
  if (typeof value !== 'string') throw new Error(`workflow ${name} must be a string`)
  return value
}

function json(value) {
  const result = snapshotJsonValue(value)
  if (result === undefined) throw new Error('workflow binding value must be lossless JSON')
  return result
}

function childRequest(value) {
  const request = object(value)
  const prompt = text(request.prompt, 'prompt')
  const provider = request.provider === undefined ? undefined : text(request.provider, 'provider')
  const model = request.model === undefined ? undefined : text(request.model, 'model')
  const label = request.label === undefined ? undefined : text(request.label, 'label')
  let schema
  if (request.schema !== undefined) {
    const candidate = object(request.schema)
    assertObjectJsonSchema(candidate)
    schema = candidate
  }
  return {
    prompt,
    ...label === undefined ? {} : { label },
    ...provider === undefined ? {} : { provider },
    ...model === undefined ? {} : { model },
    ...schema === undefined ? {} : { schema },
  }
}

function agentInfo(value) {
  const info = object(value)
  if (!Number.isSafeInteger(info.seq) || info.seq < 1) throw new Error('workflow agent sequence must be a positive integer')
  return {
    seq: info.seq,
    label: text(info.label, 'agent label'),
    childId: SessionId(text(info.childId, 'child id')),
    ...info.phase === undefined ? {} : { phase: text(info.phase, 'agent phase') },
  }
}

function progressEvent(value) {
  const event = object(value)
  switch (event.type) {
    case 'phase': return { type: 'phase', title: text(event.title, 'phase') }
    case 'log': return { type: 'log', message: text(event.message, 'log') }
    case 'agent-start': return { type: 'agent-start', info: agentInfo(event.info) }
    case 'agent-end': {
      const info = object(event.info)
      if (info.outcome !== 'completed' && info.outcome !== 'failed' && info.outcome !== 'cancelled') throw new Error('invalid workflow agent outcome')
      return { type: 'agent-end', info: { ...agentInfo(info), outcome: info.outcome } }
    }
    default: throw new Error('invalid workflow progress event')
  }
}

function progressBatch(value) {
  if (!Array.isArray(value)) throw new Error('workflow progress requires an array of events')
  return value.map(progressEvent)
}

function workflowResult(value) {
  const result = object(value)
  if (result.stopReason !== 'completed' && result.stopReason !== 'error' && result.stopReason !== 'cancelled') throw new Error('invalid workflow stop reason')
  if (!Number.isSafeInteger(result.agentsStarted) || result.agentsStarted < 0) throw new Error('invalid workflow agent count')
  if (!Object.hasOwn(result, 'value')) throw new Error('workflow result is missing its value')
  return {
    value: result.value,
    stopReason: result.stopReason,
    agentsStarted: result.agentsStarted,
    ...result.error === undefined ? {} : { error: text(result.error, 'error') },
  }
}

function renderThrown(error) {
  try {
    const stack = error?.stack
    if (typeof stack === 'string' && stack.length > 0) return stack
    const message = error?.message
    if (typeof message === 'string' && message.length > 0) return message
    return String(error)
  } catch {
    return '[unrenderable thrown value]'
  }
}

/**
 * Holder-owned workflow. Cancellation stops the program immediately; settlement waits for
 * its managed process and every admitted child startup/disposal. Engine unload does not
 * invalidate the captured runtime or subagent handles.
 */
export class AnbotWorkflowRun {
  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx
   * @param {import('@deepseek-ai/dsh-subagent').default} subagents
   * @param {import('@deepseek-ai/dsh-ptc-runtime').PtcRuntime} runtime
   * @param {string} id
   * @param {object} meta
   * @param {object} parent
   * @param {object} init
   * @param {string} provider
   * @param {object} policy
   * @param {object} observer
   * @param {AbortSignal} [signal]
   */
  constructor(ctx, subagents, runtime, id, meta, parent, init, provider, policy, observer, signal) {
    this.ctx = ctx
    this.subagents = subagents
    this.runtime = runtime
    this.id = id
    this.meta = meta
    this.parent = parent
    this.init = init
    this.provider = provider
    this.policy = policy
    this.observer = observer
    this.signal = signal

    this.controller = new AbortController()
    this.children = new Map()
    this.pending = new Set()
    this.liveAgents = new Map()
    this.started = 0
    this.terminal = false
    this.cancelReason = undefined
    this.disposed = undefined
    // #69: escalate questions and hole fills waiting on the Bot. Both settle with an
    // error when the run is stopped; unanswered work never outlives it.
    this.capabilities = init.capabilities ?? {}
    this.holes = Array.isArray(init.holes) ? init.holes : []
    this.questions = new Map()
    this.questionsAsked = 0
    this.questionsByChild = new Map()
    this.questionSeq = 0
    this.holesPending = new Map()
    this.holesFilled = new Set()
    this.controller.signal.addEventListener('abort', () => {
      this.abortWaits(this.controller.signal.reason)
    }, { once: true })

    this.externalAbort = () => { this.cancel('workflow signal aborted') }
    if (signal?.aborted) this.externalAbort()
    else signal?.addEventListener('abort', this.externalAbort, { once: true })
    this.cwd = ctx.workingDirectory.ensure(parent, this.controller.signal)
    // Consumers attach durable run recording after start() returns.
    this.result = Promise.resolve().then(() => this.drive())
  }

  /**
   * Stop the script and abort pending and published children.
   * @param {string} [reason] - Human-readable cancellation cause; the first request wins.
   */
  cancel(reason = 'workflow cancelled') {
    if (this.terminal || this.cancelReason !== undefined) return
    this.cancelReason = reason
    this.controller.abort(reason)
    for (const record of this.children.values()) void this.disposeChild(record)
  }

  /**
   * Cancel unfinished work and await the program and child cleanup.
   * @returns {Promise<void>} One shared completion promise for repeated disposal calls.
   */
  dispose() {
    this.cancel('workflow disposed')
    this.disposed ??= this.result.then(() => {})
    return this.disposed
  }

  requireActive() {
    this.controller.signal.throwIfAborted()
  }

  track(task) {
    this.pending.add(task)
    void task.then(() => { this.pending.delete(task) }, () => { this.pending.delete(task) })
    return task
  }

  bindings() {
    return {
      begin: () => { this.requireActive(); return Promise.resolve(json(this.init)) },
      startChild: value => this.track(this.startChild(childRequest(value))),
      childResult: value => this.track(this.childResult(this.child(value))),
      disposeChild: async (value) => { await this.disposeChild(this.child(value)); return null },
      progress: (value) => {
        for (const event of progressBatch(value)) this.onProgress(event)
        return Promise.resolve(null)
      },
      ...this.capabilities.holes === true
        ? { hole: value => this.track(this.holeRequest(value)) }
        : {},
    }
  }

  child(value) {
    this.requireActive()
    const callId = object(value).callId
    if (!Number.isSafeInteger(callId)) throw new Error('workflow child call id must be an integer')
    const record = this.children.get(callId)
    if (record === undefined) throw new Error('workflow child call is not active')
    return record
  }

  // #69: a child's model asks its Bot a question through the `escalate` tool. The run
  // emits the question and waits; the answer, a timeout or a cap is an ordinary result.
  async escalate(childId, question, evidence, signal) {
    if (this.capabilities.escalate !== true) return 'This workflow run does not have the escalate capability enabled.'
    if (this.questionsAsked >= QUESTIONS_PER_RUN) return `This run has already asked its limit of ${QUESTIONS_PER_RUN} questions; go on with what you have.`
    const asked = this.questionsByChild.get(childId) ?? 0
    if (asked >= QUESTIONS_PER_CHILD) return `This subagent task has already asked its limit of ${QUESTIONS_PER_CHILD} questions; go on with what you have.`
    this.requireActive()
    const record = this.childRecord(childId)
    const seq = record?.callId
    const label = record?.label ?? childId
    this.questionsAsked += 1
    this.questionsByChild.set(childId, asked + 1)
    const questionId = `${this.id}:q${++this.questionSeq}`
    const deferred = Promise.withResolvers()
    const entry = {
      runId: this.id, questionId, childId, ...(seq === undefined ? {} : { seq }), label, question, evidence,
      askedAt: Date.now(), timeoutMs: ANSWER_TIMEOUT_MS,
    }
    const settle = (outcome, answer, error) => {
      if (this.questions.get(questionId) !== entry) return
      this.questions.delete(questionId)
      clearTimeout(timeout)
      offAbort()
      this.observer.event('anbot-workflow/escalate-settled', { runId: this.id, questionId, outcome })
      if (outcome === 'answered') deferred.resolve(answer)
      else if (outcome === 'timeout') deferred.resolve(`No answer arrived within ${Math.round(ANSWER_TIMEOUT_MS / 60_000)} minutes; go on with what you have.`)
      else deferred.reject(error ?? new Error('The question was cancelled'))
    }
    entry.settle = settle
    const timeout = setTimeout(() => { settle('timeout') }, ANSWER_TIMEOUT_MS)
    timeout.unref?.()
    const onAbort = () => { settle('cancelled', undefined, new Error('The subagent task was cancelled while its question waited')) }
    const offAbort = () => signal?.removeEventListener('abort', onAbort)
    this.questions.set(questionId, entry)
    this.observer.event('anbot-workflow/escalate', { ...entry, settle: undefined })
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
    return deferred.promise
  }

  /** Resolve one waiting question with the Bot's answer; false when it is no longer open. */
  answerQuestion(questionId, answer) {
    const entry = this.questions.get(questionId)
    if (entry === undefined) return false
    entry.settle('answered', answer)
    return true
  }

  // #69: `hole(name, prompt, scope)` waits for the Bot's fill. Only a call site the host
  // listed and the user confirmed may wait; the guest checks the same list first.
  async holeRequest(value) {
    this.requireActive()
    const request = object(value)
    const name = text(request.name, 'hole name')
    const prompt = text(request.prompt, 'hole prompt')
    const site = object(request.site)
    if (!Number.isSafeInteger(site.line) || site.line < 1 || !Number.isSafeInteger(site.column) || site.column < 1) throw new Error('workflow hole site must name a line and column')
    const approved = this.holes.find(hole => hole.line === site.line && hole.column === site.column)
    if (approved === undefined || approved.name !== name) throw new Error(`hole("${name}") is not a literal call site listed for this run`)
    if (this.holesFilled.has(name)) throw new Error(`hole("${name}") was already filled in this run`)
    if (this.holesPending.has(name)) throw new Error(`hole("${name}") is already waiting in this run`)
    const deferred = Promise.withResolvers()
    this.holesPending.set(name, deferred)
    this.observer.event('anbot-workflow/hole', { runId: this.id, name, prompt, scope: json(request.scope ?? {}), at: Date.now() })
    try {
      return await deferred.promise
    } finally {
      this.holesPending.delete(name)
    }
  }

  /** Fill one waiting hole; only a name on the confirmed list is accepted. */
  fillHole(name, code) {
    if (this.capabilities.holes !== true) throw new Error('This workflow run does not have the holes capability enabled')
    if (typeof name !== 'string' || name.trim() === '') throw new Error('workflow_fill_hole needs the hole name')
    if (!this.holes.some(hole => hole.name === name)) throw new Error(`"${name}" is not a hole listed in this run's script`)
    const wait = this.holesPending.get(name)
    if (wait === undefined) throw new Error(`No hole named "${name}" is waiting in this run`)
    if (typeof code !== 'string' || code.trim() === '') throw new Error('workflow_fill_hole needs the code to run')
    this.holesFilled.add(name)
    wait.resolve(code)
    this.observer.event('anbot-workflow/hole-filled', { runId: this.id, name })
    return true
  }

  /** Called when the run stops: every unanswered question and every waiting hole fails. */
  abortWaits(reason) {
    for (const entry of [...this.questions.values()]) {
      entry.settle('cancelled', undefined, new Error(`The workflow run stopped while the question waited: ${reason}`))
    }
    for (const [name, deferred] of [...this.holesPending]) {
      this.holesPending.delete(name)
      deferred.reject(new Error(`The workflow run stopped while hole "${name}" waited: ${reason}`))
    }
  }

  childRecord(childId) {
    for (const record of this.children.values()) {
      if (record.run?.childId === childId) return record
    }
    return undefined
  }

  async startChild(request) {
    this.requireActive()
    const callId = ++this.started
    const run = await this.subagents.startActivation({
      provider: this.provider,
      label: request.label ?? `${this.meta.name} child ${callId}`,
      delivery: 'caller',
      signal: this.controller.signal,
      cwd: await this.cwd,
      prompt: [{ type: 'text', text: request.prompt }],
      parent: this.parent,
      ...request.schema === undefined ? {} : { outputSchema: request.schema },
      ...request.provider === undefined && request.model === undefined ? {} : {
        agentOptions: {
          ...request.provider === undefined ? {} : { provider: request.provider },
          ...request.model === undefined ? {} : { model: request.model },
        },
      },
    })
    const record = { callId, run, label: request.label ?? `${this.meta.name} child ${callId}` }
    this.children.set(callId, record)
    // A provider can publish after the signal fired while startup was pending.
    if (this.controller.signal.aborted) {
      await this.disposeChild(record)
      throw new Error('workflow child started after cancellation')
    }
    return { callId, childId: run.childId }
  }

  async childResult(record) {
    const signal = this.controller.signal
    signal.throwIfAborted()
    const aborted = Promise.withResolvers()
    const onAbort = () => { aborted.reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const result = await Promise.race([record.run.result, aborted.promise])
      return json({
        output: result.output,
        stopReason: result.stopReason,
        ...result.structured === undefined ? {} : { structured: result.structured },
      })
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  disposeChild(record) {
    record.disposal ??= Promise.resolve().then(() => record.run.dispose()).catch((error) => {
      this.ctx.logger.warn(`workflow-engine: child dispose failed: ${renderThrown(error)}`)
    }).finally(() => {
      this.children.delete(record.callId)
    })
    return record.disposal
  }

  onProgress(event) {
    this.requireActive()
    switch (event.type) {
      case 'phase': this.observer.phase(event.title); break
      case 'log': this.observer.log(event.message); break
      case 'agent-start':
        this.liveAgents.set(event.info.seq, event.info)
        this.observer.agentStart(event.info)
        break
      case 'agent-end': this.endAgent(event.info); break
      default: assertNever(event, 'workflow progress')
    }
  }

  endAgent(info) {
    if (!this.liveAgents.delete(info.seq)) return
    this.observer.agentEnd(info)
  }

  cancelled() {
    return { value: null, stopReason: 'cancelled', error: `workflow run cancelled: ${this.cancelReason}`, agentsStarted: this.started }
  }

  async drive() {
    let result
    try {
      const cwd = await this.cwd
      this.requireActive()
      if (this.runtime.sandboxMode === undefined && this.policy.mode !== 'danger-full-access') {
        throw new Error(`workflow runtime cannot enforce the ${this.policy.mode} file policy`)
      }
      const outcome = await this.runtime.run(this.runtime.resolve({
        program: {
          'function-body': PROGRAM,
          repl: `await (async () => {\n${PROGRAM}\n})()`,
          script: `(async () => {\n${PROGRAM}\n})()`,
        }[this.runtime.programFormat],
        bindings: [{ global: 'workflowHost', functions: this.bindings() }],
        cwd,
        ...this.runtime.sandboxMode === undefined ? {} : { sandboxPolicy: this.policy },
        timeoutMs: null,
        signal: this.controller.signal,
      }))
      this.terminal = true
      if (this.cancelReason !== undefined) result = this.cancelled()
      else if (outcome.error !== undefined) result = { value: null, stopReason: 'error', error: `workflow execution failed (${outcome.error.kind}): ${outcome.error.message}`, agentsStarted: this.started }
      else result = workflowResult(outcome.value)
    } catch (error) {
      this.terminal = true
      result = this.cancelReason === undefined
        ? { value: null, stopReason: 'error', error: renderThrown(error), agentsStarted: this.started }
        : this.cancelled()
    } finally {
      this.terminal = true
      this.signal?.removeEventListener('abort', this.externalAbort)
      this.controller.abort('workflow settled')
      // Disposing published children releases binding waits; pending starts may publish more.
      for (const record of this.children.values()) void this.disposeChild(record)
      while (this.pending.size > 0) await Promise.allSettled([...this.pending])
      await Promise.all([...this.children.values()].map(record => this.disposeChild(record)))
      this.children.clear()
      for (const info of this.liveAgents.values()) this.endAgent({ ...info, outcome: 'cancelled' })
    }
    return result
  }
}
