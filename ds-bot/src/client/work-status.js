import { createElement as h, useEffect, useState } from 'react'
import { AgentTimeline } from 'agent-native'
import { AgentOrb } from '@firexcore/agent-orbs'
import { Elapsed, Shimmer } from './cells.js'
import { t } from './i18n.js'

// The status ornament comes from @firexcore/agent-orbs (MIT; see NOTICE): its
// Canvas 2D scenes name the work instead of replaying a generic spinner. The
// names below map DSH's states to the library's ten scenes.
export const ORB_STATE = {
  thinking: 'shaping',
  searching: 'searching',
  working: 'working',
  sending: 'connecting',
  alert: 'waiting',
  done: 'composing',
  orbit: 'weaving',
  idle: 'breathing',
}
export const SUBAGENT_STATE = { weave: 'weaving', connect: 'connecting', solve: 'solving' }

export const workStatusOf = prefs => (prefs?.workStatus === 'compact' ? 'compact' : prefs?.workStatus === 'feed' ? 'feed' : 'full')
export const workOrbOf = prefs => prefs?.workOrb !== false
export const workMetricsOf = prefs => prefs?.workMetrics !== false
export const workSpeedOf = prefs => ([0.5, 0.75, 1, 1.5, 2].includes(prefs?.orbSpeed) ? prefs.orbSpeed : 1)
export const loadingStateOf = prefs => (['shaping', 'breathing', 'waiting'].includes(prefs?.loadingStyle) ? prefs.loadingStyle : 'shaping')
export const subagentStateOf = prefs => (['weaving', 'connecting', 'solving'].includes(prefs?.subagentStyle) ? prefs.subagentStyle : 'weaving')

export function stateFor(tool, state, prefs) {
  const subagent = typeof tool === 'string' && (tool === 'subagent' || tool.startsWith('subagent_') || tool === 'delegate_work')
  if (subagent) return subagentStateOf(prefs)
  if (!tool && (state === 'thinking' || state === 'idle' || !state)) return loadingStateOf(prefs)
  return ORB_STATE[state] ?? 'working'
}

export function OrbMark({ tool, state, prefs }) {
  return h(AgentOrb, {
    state: stateFor(tool, state, prefs),
    size: 32,
    speed: workSpeedOf(prefs),
    paused: prefs?.effects === 'off',
    theme: globalThis.document?.body?.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light',
    ...(typeof prefs?.accent === 'string' ? { accent: prefs.accent } : {}),
    'aria-hidden': true,
    focusable: 'false',
    style: { flex: 'none', display: 'block' },
  })
}

function secondsOf(start, end) {
  if (!Number.isFinite(start) || start <= 0) return 0
  const until = Number.isFinite(end) && end > 0 ? end : Date.now()
  return Math.max(0, Math.round((until - start) / 1000))
}

// Counts from the turn's start until its first tool. Once a tool arrives the
// figure is frozen, so it reads as the time spent thinking rather than a second
// clock that keeps running through the work.
function ThinkClock({ start, frozenAt }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!Number.isFinite(start) || start <= 0 || (Number.isFinite(frozenAt) && frozenAt > 0)) return undefined
    const timer = setInterval(() => setTick(value => value + 1), 1000)
    return () => clearInterval(timer)
  }, [start, frozenAt])
  return h('span', { className: 'bt-work-think' }, t('Thinking {seconds}s', { seconds: secondsOf(start, frozenAt) }))
}

export function countText(count) {
  return t(count === 1 ? '1 action' : '{count} actions', { count })
}

const compactCount = count => (count >= 1e6
  ? `${(count / 1e6).toFixed(2)}M`
  : count >= 1e3 ? `${(count / 1e3).toFixed(2)}K` : String(count))
const speedText = speed => (speed >= 1000 ? String(Math.round(speed)) : (Math.round(speed * 100) / 100).toFixed(2))

export function statsOf(values) {
  const stats = values?.sessionStats
  const usage = values?.tokenUsage
  const decodeTokens = Number(stats?.decodeTokens ?? 0)
  const decodeMs = Number(stats?.decodeMs ?? 0)
  const speed = decodeMs > 0 && decodeTokens > 0 ? decodeTokens / (decodeMs / 1000) : null
  const outputTokens = Number(usage?.outputTokens ?? 0)
  const tokens = (usage?.uncachedInputTokens ?? 0) + (usage?.cacheReadTokens ?? 0)
    + (usage?.cacheWriteTokens ?? 0) + outputTokens
  return { speed, tokens: tokens > 0 ? tokens : null, outputTokens, decodeTokens, decodeMs }
}

// The latest step's own pace, not the session's running average. When the sample
// carries its read time, output tokens per wall-clock second is the live rate a
// reader sees; otherwise the decode clock's newest step is the best measure. With
// no new tokens yet, the last pace holds instead of falling back to the average.
export function liveSpeedOf(sample, previous) {
  if (sample === null || sample === undefined) return previous?.speed ?? null
  if (previous && Number.isFinite(sample.at) && Number.isFinite(previous.at)
    && sample.outputTokens > previous.outputTokens) {
    const seconds = (sample.at - previous.at) / 1000
    if (seconds >= 0.2) return (sample.outputTokens - previous.outputTokens) / seconds
  }
  if (previous && sample.decodeTokens > previous.decodeTokens && sample.decodeMs > previous.decodeMs) {
    const tokens = sample.decodeTokens - previous.decodeTokens
    const ms = sample.decodeMs - previous.decodeMs
    return tokens / (ms / 1000)
  }
  return previous?.speed ?? sample.speed
}

// The three-line status the user asked for: what the turn is doing, the phrase
// it changes with, and the figures DSH already keeps. Compact keeps the old row.
const phraseText = text => (/[。！？.!?…]$/.test(text) ? text : `${text}…`)

const KIND_ORDER = ['read', 'search', 'run', 'edit', 'write', 'web', 'agents', 'code', 'tools']
const KIND_LABELS = {
  read: 'Files read', search: 'Searches', run: 'Commands run', edit: 'Files edited',
  write: 'Files written', web: 'Web accesses', agents: 'Subagents', code: 'Code runs', tools: 'Tool calls',
}
export const kindLine = kinds => Object.entries(kinds ?? {})
  .filter(([, count]) => Number.isFinite(count) && count > 0)
  .sort((left, right) => KIND_ORDER.indexOf(left[0]) - KIND_ORDER.indexOf(right[0]))
  .slice(0, 4)
  .map(([kind, count]) => `${t(KIND_LABELS[kind] ?? 'Tool calls')} ${count}`)
  .join(' · ')

// The last few actions in the turn as a timeline, not a flat list. AgentTimeline
// owns the step status, per-step timers and the connector rail; this plugin owns
// only the labels and the compact styling.
export function WorkTimeline({ trail }) {
  if (!Array.isArray(trail) || trail.length === 0) return null
  const shown = trail.slice(-6)
  const active = shown.findLast(item => item.doneAt === undefined)?.id
  const steps = shown.map(item => ({
    id: item.id,
    label: item.text,
    description: item.tool && item.tool !== 'cli' ? item.tool : undefined,
    status: item.doneAt === undefined ? 'running' : 'complete',
    startedAt: item.at,
    completedAt: item.doneAt,
  }))
  return h('details', { className: 'bt-work-log', open: true },
    h('summary', { className: 'bt-work-log-sum' },
      h('span', { className: 'bt-work-log-title' }, t('Recent steps')),
      h('span', { className: 'bt-work-log-count' }, `· ${steps.length}`)),
    h(AgentTimeline, {
      steps,
      activeStepId: active,
      showElapsedTime: true,
      showConnectors: true,
      autoScroll: false,
      classNames: {
        root: 'bt-work-timeline',
        step: 'bt-work-step',
        indicator: 'bt-work-step-ind',
        stepBody: 'bt-work-step-body',
        connector: 'bt-work-connector',
      },
    }))
}

export function WorkStatus({ phrase, startAt, toolCount, firstToolAt, stats, metrics, trail, kinds }) {
  const counts = kindLine(kinds)
  return h('span', { className: 'bt-work' },
    h('span', { className: 'bt-work-top' },
      counts ? h('span', { className: 'bt-work-counts' }, counts) : toolCount > 0 ? h('span', { className: 'bt-work-count' }, countText(toolCount)) : null,
      toolCount > 0 ? h('span', { className: 'bt-work-dot', 'aria-hidden': true }, '·') : null,
      h(ThinkClock, { start: startAt, frozenAt: firstToolAt })),
    h('span', { className: 'bt-work-phrase' }, h(Shimmer, { key: phrase.key }, phraseText(phrase.text))),
    h('span', { className: 'bt-work-meta' },
      h(Elapsed, { at: startAt, bare: true, className: 'bt-work-elapsed' }),
      metrics && stats?.speed ? h('span', { className: 'bt-work-sep', 'aria-hidden': true }, '·') : null,
      metrics && stats?.speed ? h('span', { key: `speed:${speedText(stats.speed)}`, className: 'bt-work-speed', title: t('{speed} tokens per second', { speed: speedText(stats.speed) }) }, `${speedText(stats.speed)} tok/s`) : null,
      metrics && stats?.tokens ? h('span', { className: 'bt-work-sep', 'aria-hidden': true }, '·') : null,
      metrics && stats?.tokens ? h('span', { key: `tokens:${stats.tokens}`, className: 'bt-work-tokens', title: t('{count} tokens in this Session', { count: stats.tokens }) }, `${compactCount(stats.tokens)} tokens`) : null),
      h(WorkTimeline, { trail }))
}
