// Anbot's Workflow engine: a port of DSH's base engine behind the same `workflowEngine`
// seam, with the seven capability switches as plugin config. All seven default off and add
// no behavior in this slice; the port stays at parity with @deepseek-ai/dsh-workflow-ptc.
// Ported from @deepseek-ai/dsh-workflow-ptc 0.2.2-rc.5 (MIT); see NOTICE.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { Script } from 'node:vm'
import { WorkflowEngine, WorkflowError, WorkflowRunId } from '@deepseek-ai/dsh-workflow'
import { AnbotWorkflowRun } from './run.js'
import { validateMeta } from './meta.js'
import { literalHoles } from './holes.js'

export const ENGINE_NAME = 'ds-bot/workflow-engine'
// The switches the engine row may carry; this slice gives them a place and a report only.
export const ENGINE_SWITCHES = Object.freeze(['journal', 'resume', 'escalate', 'holes', 'world', 'report', 'budget'])
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version

const DEFAULT_CONFIG = Object.freeze({
  provider: 'spawn',
  maxConcurrentAgents: 0,
  maxTotalAgents: 1000,
  maxItemsPerCall: 4096,
  syncTimeoutMs: 5000,
})

const META_STATEMENT = /^\s*export\s+const\s+meta\b/

const natural = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

// Normalize the row config once at activation. DSH's base engine validates these with a
// static Config schema; this does the same checks without adding a schema dependency.
export function normalizeConfig(config = {}) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('workflow-engine config must be an object')
  const provider = config.provider === undefined ? DEFAULT_CONFIG.provider : config.provider
  if (typeof provider !== 'string') throw new Error('workflow-engine provider must be a string')
  const limits = {}
  for (const key of ['maxConcurrentAgents', 'maxTotalAgents', 'maxItemsPerCall', 'syncTimeoutMs']) {
    const value = config[key] === undefined ? DEFAULT_CONFIG[key] : config[key]
    if (!natural(value)) throw new Error(`workflow-engine ${key} must be a non-negative integer`)
    if (key !== 'maxConcurrentAgents' && value < 1) throw new Error(`workflow-engine ${key} must be at least 1`)
    limits[key] = value
  }
  const capabilities = {}
  for (const name of ENGINE_SWITCHES) {
    const value = config[name] === undefined ? false : config[name]
    if (typeof value !== 'boolean') throw new Error(`workflow-engine ${name} must be a boolean`)
    capabilities[name] = value
  }
  return { ...limits, provider, capabilities }
}

// Reject invalid JavaScript synchronously before publishing a workflow run.
// The guest compiles the same async wrapper in its own process.
function assertBodyParses(body, name) {
  if (META_STATEMENT.test(body)) {
    throw new WorkflowError('workflow meta rides the `meta` request field, not the script: remove the `export const meta = {...}` statement from the body', 'SCRIPT_PARSE')
  }
  try {
    // Parse only — the script object is discarded, nothing executes.
    void new Script(`(async () => {\n${body}\n})()`, { filename: `workflow:${name}`, lineOffset: -1 })
  } catch (error) {
    throw new WorkflowError(`workflow script does not parse: ${String(error)}`, 'SCRIPT_PARSE', { cause: error })
  }
}

// Resolve one run's provider route before publishing work.
function resolveSubagentProvider(ctx, configured, override) {
  const provider = override ?? configured
  if (provider.length === 0 || provider !== provider.trim()) {
    throw new WorkflowError('workflow subagentProvider must be a non-empty normalized string', 'INVALID_ARGUMENT')
  }
  if (ctx.subagents.getProvider(provider) === undefined) {
    throw new WorkflowError(`no subagent provider registered for "${provider}"`, 'AGENT_START')
  }
  return provider
}

// Resolve one run's total-child cap against the engine deployment ceiling.
function resolveMaxTotalAgents(requested, ceiling) {
  if (requested === undefined) return ceiling
  if (!Number.isSafeInteger(requested) || requested < 1) {
    throw new WorkflowError('workflow maxTotalAgents must be a positive safe integer', 'INVALID_ARGUMENT')
  }
  if (requested > ceiling) {
    throw new WorkflowError(`workflow maxTotalAgents ${requested} exceeds the engine ceiling ${ceiling}`, 'INVALID_ARGUMENT')
  }
  return requested
}

/**
 * The PTC-backed workflow engine. `start()` validates the script up front
 * (meta + a host-side body parse) and returns a run whose `result` never rejects;
 * the `workflow/*` events fire around the run per the seam contract.
 */
export class AnbotWorkflowEngine extends WorkflowEngine {
  constructor(ctx, config) {
    super(ctx)
    if (ctx.ptcRuntime.language !== 'typescript') throw new Error('workflow-engine requires the Node TypeScript PTC runtime')
    this.config = normalizeConfig(config)
    // Live runs and the child sessions that belong to them, so a subagent's `escalate`
    // tool call can find its run. Both are process memory; the run follows the Session.
    this.runs = new Map()
    this.childRuns = new Map()
    this.control = {
      answer: (runId, questionId, answer) => {
        const run = this.runs.get(runId)
        if (run === undefined) throw new Error('This workflow run is not live in this engine')
        if (run.answerQuestion(questionId, answer) !== true) throw new Error('This question is no longer open in the run')
        return true
      },
      fillHole: (runId, name, code) => {
        const run = this.runs.get(runId)
        if (run === undefined) throw new Error('This workflow run is not live in this engine')
        return run.fillHole(name, code)
      },
      live: runId => this.runs.has(runId),
    }
  }

  /** The run a child session belongs to, walking up through nested subagents. */
  runForChild(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    let current = sessionId
    const seen = new Set()
    while (typeof current === 'string' && current !== '' && seen.size < 16 && !seen.has(current)) {
      const run = this.childRuns.get(current)
      if (run !== undefined) return run
      seen.add(current)
      const session = this.ctx.get?.('sessions')?.get?.(current)
      const parent = session?.header?.parentSession
      current = typeof parent === 'string' ? parent : undefined
    }
    return undefined
  }

  /**
   * Validate and execute a workflow script in a sandboxed Node process. Throws
   * WorkflowError synchronously for a request that cannot begin; once a run is
   * returned, every failure resolves through `result.stopReason` instead.
   */
  start(request) {
    const meta = validateMeta(request.meta)
    assertBodyParses(request.script, meta.name)
    const subagentProvider = resolveSubagentProvider(this.ctx, this.config.provider, request.subagentProvider)
    const maxTotalAgents = resolveMaxTotalAgents(request.maxTotalAgents, this.config.maxTotalAgents)
    const id = WorkflowRunId(randomUUID())
    const info = { id, meta }
    const limits = {
      maxConcurrentAgents: this.config.maxConcurrentAgents === 0
        ? Math.min(16, Math.max(1, availableParallelism() - 2))
        : this.config.maxConcurrentAgents,
      maxTotalAgents,
      maxItemsPerCall: this.config.maxItemsPerCall,
      syncTimeoutMs: this.config.syncTimeoutMs,
    }
    const capabilities = this.config.capabilities
    const init = {
      meta,
      body: request.script,
      ...request.args !== undefined ? { args: structuredClone(request.args) } : {},
      limits,
      capabilities,
      ...capabilities.holes ? { holes: literalHoles(request.script) } : {},
    }
    // Captured service handles keep a holder-owned run usable after engine unload.
    const runCtx = this.ctx
    const subagents = runCtx.subagents
    const run = new AnbotWorkflowRun(
      runCtx,
      subagents,
      runCtx.ptcRuntime,
      id,
      meta,
      request.parent,
      init,
      subagentProvider,
      runCtx.sandboxPolicy.resolve({ session: request.parent.session }),
      {
        phase: (title) => { this.emitWorkflowEvent('workflow/phase', info, title) },
        log: (message) => { this.emitWorkflowEvent('workflow/log', info, message) },
        agentStart: (agent) => { this.emitWorkflowEvent('workflow/agent-start', info, agent) },
        agentEnd: (agent) => { this.emitWorkflowEvent('workflow/agent-end', info, agent) },
        event: (name, payload) => { this.emitWorkflowEvent(name, info, payload) },
        childStart: (record) => { this.childRuns.set(record.run.childId, run) },
      },
      request.signal,
    )
    this.runs.set(id, run)
    void run.result.then(() => {
      this.runs.delete(id)
      for (const [childId, mapped] of this.childRuns) {
        if (mapped === run) this.childRuns.delete(childId)
      }
    })

    this.emitWorkflowEvent('workflow/start', info)
    // `workflow/end` fires as the (never-rejecting) result settles, with the
    // outcome DATA only — the value stays with the run's holder.
    void run.result.then((settled) => {
      this.emitWorkflowEvent('workflow/end', info, {
        stopReason: settled.stopReason,
        ...settled.error !== undefined ? { error: settled.error } : {},
        agentsStarted: settled.agentsStarted,
      })
    })

    return run
  }
}

/**
 * Register this engine's name, version and actual switches with ds-bot when its service
 * is present. A profile without ds-bot keeps the engine at parity and registers nothing.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} capabilities
 */
function registerWithDsBot(ctx, capabilities) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['dsBotWorkflowEngine'], (sub) => {
    const stop = sub.dsBotWorkflowEngine.register({ name: ENGINE_NAME, version: VERSION, capabilities })
    sub.effect(() => () => { stop?.() }, 'workflow-engine registration')
  })
}

export const name = 'workflow-engine'
export const inject = ['subagents', 'ptcRuntime', 'sandboxPolicy', 'workingDirectory']

export function apply(ctx, config = {}) {
  const engine = new AnbotWorkflowEngine(ctx, config)
  registerWithDsBot(ctx, engine.config.capabilities)
  return engine
}

export { validateMeta }
