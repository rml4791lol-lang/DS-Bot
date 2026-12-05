import { createElement as h, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { memo } from './memo.js'
import { FishLogo } from './dsh-primitives.js'
import { isMainOf } from './sources.js'
import { currentPart, previewOf, relativeShort } from './text.js'
import { PlusIcon, SearchIcon, SidebarIcon, GearIcon, PinMarkIcon, PhoneIcon, PlugIcon, SwitchIcon, ChevronRightIcon, CloudDownloadIcon } from './icons.js'
import { lookOf, MAIN_LOOK } from './characters.js'
import { ANBOT_MARKS } from './marks/anbot-assets.js'
import { botState, BotAvatar, RoomAvatar } from './mark.js'
import { AgentBadge } from './agent-badge.js'
import { SidebarTaskPill, taskCountsOf } from './bot-tasks.js'
import { reducedMotion } from './activity-row.js'
import { Shimmer, workPhrase } from './cells.js'
import { SPRING_GLIDE, SPRING_POP, SPRING_SHAPE, useLinger, useViewport, viewBottom } from './motion.js'
import { hostText, t } from './i18n.js'
import { clientErrors } from './diagnostics.js'
import { showsDshRow } from './dsh-offer.js'
import { quietly } from './diagnostics.js'
import { frameLayout, dragColumn, RAIL_WIDTH, FALLBACK_SIDEBAR_WIDTH, userSidebarToggle } from './frame-layout.js'
import { chatRoom, dshCollapsed } from './frame-watch.js'
import { useEscape } from './overlay-hooks.js'
import { pyramidOf } from '../shared/left-column.js'
import { SideEntries } from './side-entries.js'
import { AccountSeat, AccountMenu } from './account-menu.js'
import { useLeadNotes } from './lead-line.js'

// Maximum retries to collapse DSH's own sidebar before stopping, so a shell that
// stays uncollapsed never spins data-bt-collapsing and re-renders forever (#2050).
export const MAX_COLLAPSE_RETRIES = 3

// -------------------------------------------------------------------------
// Sidebar

// Manual "Mark as Unread" lasts until the conversation is opened again.
function useMarkedUnread(id, active, marked, actions) {
  useEffect(() => {
    if (active && marked) actions.clearUnread(id)
  }, [active, marked])
}

const PinMark = () => h('span', { className: 'bt-pin', 'aria-hidden': true }, h(PinMarkIcon))

// The rail shows a row's name only on hover; the wide list does so when the name is
// cut, which only the laid-out row can tell, so it is measured as the pointer enters.
const nameIfCut = (event) => {
  const row = event.currentTarget
  const name = row.querySelector('.bt-row-title')
  if (name && name.scrollWidth > name.clientWidth) row.title = name.textContent
  else row.removeAttribute('title')
}

const useFalse = () => false
const useEmptyArrayJson = () => '[]'
const useNullJson = () => 'null'

// Pinned rows stay above the others inside their own tier; the tier keeps its
// structural order otherwise (main-Bot order, roster order).
export const pinnedFirst = (items, itemOf = item => item) => items
  .map((item, index) => ({ item, index }))
  .sort((a, b) => Number(Boolean(itemOf(b.item).pinned)) - Number(Boolean(itemOf(a.item).pinned)) || a.index - b.index)
  .map(({ item }) => item)

// Whether an approval waits for the user: for a Bot, in its own chat; for a group,
// from any of its members in that group (both DSH tool approvals and computer-use asks).
const useApproval = (useWork, useComputer, matchApproval, matchAsk) => {
  const useReadWork = useWork ?? useFalse
  const useReadComputer = useComputer ?? useFalse
  const tool = useReadWork(work => (work.approvals ?? []).some(matchApproval))
  const app = useReadComputer(comp => Object.values(comp?.asks ?? {}).some(matchAsk))
  return tool || app
}

const hasPendingRequest = list => Array.isArray(list) && list.some(entry => entry?.status === 'pending')

// Pending user-action cards stored on the roster for one Bot's DM:
// skill / AGENTS.md learning proposals, secret / connector / mail approvals,
// and ask_user / show_view cards.
export function botPendingOf(roster, bot) {
  const id = bot.id
  const part = currentPart(bot)
  const learning = (roster?.learning?.[id]?.length ?? 0) > 0
  const cardApproval = hasPendingRequest(roster?.secretRequests?.[id])
    || hasPendingRequest(roster?.connectorRequests?.[id])
    || hasPendingRequest(roster?.mailRequests?.[id])
  const question = roster?.questions?.[part] !== undefined || roster?.views?.[part] !== undefined
  return { learning, cardApproval, question }
}

// Work running in group Sessions, as "botId|tool" keys so a row redraws only when it
// changes: the groups one Bot works in, or the members at work in one group.
// Picked as text, so a row redraws only when what it shows changes.
const useGroupWork = (useWork, pick) => {
  const useReadWork = useWork ?? useEmptyArrayJson
  const raw = useReadWork(work => JSON.stringify(pick(work.rooms ?? {})))
  return useMemo(() => JSON.parse(raw), [raw])
}
const doingOf = ({ tool, said, note, target, switching }) => ({ tool, said, note, target, switching })
const workLine = (lead, doing, more) => h(Shimmer, null, `${lead} · ${workPhrase(doing)}…${more > 0 ? ` +${more}` : ''}`)
// The row already names the Bot; its own-chat preview is just what it is doing.
const doingLine = doing => h(Shimmer, null, `${workPhrase(doing)}…`)
// The Bots and groups a Bot waits for (handoffs.js), by the names they have now.
const waitingFor = (roster, waits) => {
  const names = [...(waits?.bots ?? []).map(id => roster.byId[id]?.name), ...(waits?.rooms ?? []).map(id => roster.roomsById[id]?.name)].filter(Boolean)
  return names.length === 0 ? '' : t('Waiting for {names}', { names: names.join(t(' and ')) })
}

const sameBotRow = (a, b) => a.bot === b.bot
  && a.wide === b.wide
  && a.marked === b.marked
  && a.actions === b.actions
  && a.useSessions === b.useSessions
  && a.useBotCompletions === b.useBotCompletions
  && a.useSessionStatus === b.useSessionStatus
  && a.useSessionRetainInfo === b.useSessionRetainInfo
  && a.useActivity === b.useActivity
  && a.useWork === b.useWork
  && a.useComputer === b.useComputer
  && a.roster.mainBotId === b.roster.mainBotId
  && a.roster.mainBotIds === b.roster.mainBotIds
  && a.roster.byId === b.roster.byId
  && a.roster.roomsById === b.roster.roomsById
  && a.roster.exchangeTurns === b.roster.exchangeTurns
  && a.roster.learning === b.roster.learning
  && a.roster.secretRequests === b.roster.secretRequests
  && a.roster.connectorRequests === b.roster.connectorRequests
  && a.roster.mailRequests === b.roster.mailRequests
  && a.roster.questions === b.roster.questions
  && a.roster.views === b.roster.views
  && a.compact === b.compact
  && a.grade === b.grade
  && a.note === b.note
  && a.onPage === b.onPage

export const BotRow = memo(function BotRow({ bot, roster, actions, useSessions, useBotCompletions, useSessionStatus, useSessionRetainInfo, useActivity, useWork, useComputer, wide, marked, compact = false, grade, note, onPage = false }) {
  const id = bot.id
  const part = currentPart(bot)
  const preview = useSessions(list => previewOf(list, part, roster.exchangeTurns[part]))
  const completionUnread = useBotCompletions(unread => unread[part] === true)
  const running = useSessionStatus(map => map.get(part)?.running === true)
  const active = useSessionRetainInfo(part, info => (info?.retainedBy?.mainView ?? 0) > 0)
  const pendingInteraction = useSessionStatus(map => map.get(part)?.pendingInteraction !== undefined)
  const unread = pendingInteraction || completionUnread || (marked && !active)
  useMarkedUnread(id, active, marked, actions)
  const main = isMainOf(roster, id)
  const tile = roster.mainBotId === id
  const fgApproval = useApproval(
    useWork,
    useComputer,
    entry => entry.roomId === undefined && entry.botId === id && entry.taskId === undefined && entry.answerable !== false,
    ask => ask.roomId === undefined && ask.botId === id,
  )
  const useReadBgWork = useWork ?? useFalse
  const bgApproval = useReadBgWork(work => (work.approvals ?? []).some(entry => entry.roomId === undefined && entry.botId === id && entry.taskId !== undefined && entry.answerable !== false))
  const pending = botPendingOf(roster, bot)
  const blockingApproval = fgApproval || pending.cardApproval
  const nonBlockingApproval = bgApproval || pending.learning
  const approval = blockingApproval || nonBlockingApproval
  const alert = approval || pending.question
  const doing = useActivity(map => map[id])
  // Work in a group runs in a Session of its own, so the Bot's chat stays idle meanwhile.
  const groups = useGroupWork(useWork, rooms => Object.entries(rooms).flatMap(([roomId, entries]) => entries.filter(entry => entry.botId === id).map(entry => ({ id: roomId, ...doingOf(entry) }))))
  const away = !running && groups.length > 0
  // Group approvals live on the group's row and header island, not on the Bot's
  // own DM avatar (#1623). Blocking DM approvals/questions override 'working' so
  // a running turn paused on a card still wears the alert mark; any remaining
  // 'alert' activity comes from a group, background-task, or unanswerable approval
  // and is stripped while the foreground turn runs.
  const blockingAlert = blockingApproval || pending.question
  const dmDoing = blockingAlert ? 'alert' : doing === 'alert' ? undefined : doing
  const state = botState(running || away, dmDoing, alert)
  const waitLine = blockingApproval ? t('Waiting for your approval') : pending.question ? t('Waiting for your answer') : null
  const deferredWaitLine = nonBlockingApproval ? t('Waiting for your approval') : null
  // A Bot running in its own chat previews what it is doing, like a group's row.
  const runningLine = running && doing && doing !== 'alert' ? doingLine(doing) : null
  const awayLine = away ? workLine(roster.roomsById[groups[0].id]?.name ?? t('a group chat'), groups[0], groups.length - 1) : null
  const useReadWaits = useWork ?? useNullJson
  const waitsRaw = useReadWaits(work => JSON.stringify(work.waiting?.[id] ?? null))
  const waits = useMemo(() => JSON.parse(waitsRaw), [waitsRaw])
  const waitsFor = state === 'waiting' ? waitingFor(roster, waits) : ''
  if (bot.hidden && !active && !main) return null
  const onContextMenu = (event) => {
    event.preventDefault()
    actions.openMenu({ kind: 'bot', id, x: event.clientX, y: event.clientY })
  }
  const pinned = bot.pinned === true && !tile
  const taskCounts = taskCountsOf({ bot })
  const openTasks = () => { actions.openSession(id); actions.openTaskDeck?.(id) }
  const label = [bot.name, main ? t('Main Bot') : '', pinned ? t('Pinned') : '', running || away ? t('Working') : '', taskCounts.active > 0 ? t('{count} background tasks running', { count: taskCounts.active }) : '', waitsFor, waitLine || deferredWaitLine || '', unread ? t('Unread activity') : ''].filter(Boolean).join(', ')
  if (tile && wide) {
    return h('div', { className: 'bt-tile-wrap' }, h('button', {
      type: 'button', className: 'bt-tile', 'aria-label': label, 'aria-current': active && !onPage ? 'page' : undefined,
      'data-bot-id': id, title: waitLine || deferredWaitLine || preview || bot.name, onClick: () => actions.openSession(id), onContextMenu,
    },
    h(BotAvatar, { bot, size: 60, state, main: true }),
    h('span', { className: 'bt-tile-name' }, bot.name),
    bot.role ? h('span', { className: 'bt-chip' }, bot.role) : null,
    h(SidebarTaskPill, { active: taskCounts.active, waitingApproval: taskCounts.waitingApproval, queued: taskCounts.queued, onClick: openTasks })))
  }
  return h('button', {
    type: 'button', className: compact ? 'bt-row bt-row-compact' : 'bt-row', 'aria-label': label, 'aria-current': active && !onPage ? 'page' : undefined,
    'data-bot-id': id, title: wide ? undefined : bot.name,
    onMouseEnter: wide ? nameIfCut : undefined, onClick: () => actions.openSession(id), onContextMenu,
  },
  h(BotAvatar, { bot, size: wide ? (compact ? 26 : 36) : 44, state, main }),
  pinned && !wide ? h(PinMark) : null,
  wide ? h('span', { className: 'bt-row-body' },
    h('span', { className: 'bt-row-name' }, h('span', { className: 'bt-row-title' }, bot.name), bot.engine ? h(AgentBadge, { engine: bot.engine }) : null, (bot.managers?.length ?? 0) > 1 ? h('span', { className: 'bt-pin', title: t('Managed by several leads'), 'aria-label': t('Managed by several leads') }, h(LinkIcon)) : null, pinned ? h(PinMark) : null, h(SidebarTaskPill, { active: taskCounts.active, waitingApproval: taskCounts.waitingApproval, queued: taskCounts.queued, onClick: openTasks })),
    note ? h('span', { className: 'bt-row-preview' }, note)
      : waitLine ? h('span', { className: 'bt-row-preview bt-row-preview-wait' }, waitLine)
        : runningLine ? h('span', { className: 'bt-row-preview' }, runningLine)
          : awayLine ? h('span', { className: 'bt-row-preview' }, awayLine)
            : deferredWaitLine ? h('span', { className: 'bt-row-preview bt-row-preview-wait' }, deferredWaitLine)
              : waitsFor ? h('span', { className: 'bt-row-preview' }, waitsFor)
                : preview ? h('span', { className: 'bt-row-preview' }, preview) : null) : null,
  wide && grade ? h('span', { className: 'bt-grade', 'data-g': grade, role: 'img', 'aria-label': t('Rank {grade}', { grade }) }, grade) : null,
  wide && alert && !active ? h('span', { className: 'bt-unread bt-unread-wait', 'aria-hidden': true })
    : wide && unread && !active ? h('span', { className: 'bt-unread', 'aria-hidden': true })
      : !wide && !active && (alert || unread) ? h('span', { className: `bt-dot${alert ? ' bt-dot-wait' : ''}`, 'aria-hidden': true }) : null)
}, sameBotRow, 'BotRow')

// A chain says this professional Bot is configured and managed by more than one lead.
const LinkIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
  h('path', { d: 'M8.5 11.5l3-3M9.3 6.6l1-1a2.8 2.8 0 0 1 4 4l-1 1M10.7 13.4l-1 1a2.8 2.8 0 0 1-4-4l1-1' }))

const sameRoomRow = (a, b) => a.room === b.room
  && a.wide === b.wide
  && a.marked === b.marked
  && a.actions === b.actions
  && a.useSessions === b.useSessions
  && a.useSessionStatus === b.useSessionStatus
  && a.useSessionRetainInfo === b.useSessionRetainInfo
  && a.useWork === b.useWork
  && a.useComputer === b.useComputer
  && a.roster.byId === b.roster.byId
  && a.onPage === b.onPage

const RoomRow = memo(function RoomRow({ room, roster, actions, useSessions, useSessionStatus, useSessionRetainInfo, useWork, useComputer, wide, marked, onPage = false }) {
  const id = room.id
  // The group's own Session is a chain of parts; the row shows the current one.
  const sessionId = room.sessionId ?? id
  const fallback = useSessions(list => previewOf(list, sessionId))
  const preview = room.preview?.replace(/\s+/g, ' ').trim() || fallback
  const active = useSessionRetainInfo(sessionId, info => (info?.retainedBy?.mainView ?? 0) > 0)
  const unread = useSessionStatus(map => map.get(sessionId)?.completionUnread === true) || (marked && !active)
  useMarkedUnread(id, active, marked, actions)
  const approval = useApproval(useWork, useComputer, entry => entry.roomId === id && entry.answerable !== false, ask => ask.roomId === id)
  const members = useGroupWork(useWork, rooms => (rooms[id] ?? []).filter(entry => entry.botId !== undefined).map(entry => ({ id: entry.botId, ...doingOf(entry) })))
  const first = roster.byId[members[0]?.id]
  const workingLine = first ? workLine(first.name, members[0], members.length - 1) : null
  if (room.hidden && !active) return null
  const pinned = room.pinned === true
  const taskCounts = taskCountsOf({ room, roster })
  const openTasks = () => { actions.openSession(id); actions.openTaskDeck?.(id) }
  const label = [room.name, pinned ? t('Pinned') : '', members.length > 0 ? t('Working') : '', taskCounts.active > 0 ? t('{count} background tasks running', { count: taskCounts.active }) : '', approval ? t('Waiting for your approval') : ''].filter(Boolean).join(', ')
  return h('button', {
    type: 'button', className: 'bt-row', 'aria-label': label, 'aria-current': active && !onPage ? 'page' : undefined,
    'data-room-id': id, title: wide ? undefined : room.name,
    onMouseEnter: wide ? nameIfCut : undefined, onClick: () => actions.openSession(id),
    onContextMenu: (event) => { event.preventDefault(); actions.openMenu({ kind: 'room', id, x: event.clientX, y: event.clientY }) },
  },
  h(RoomAvatar, { room, roster, size: wide ? 36 : 44 }),
  pinned && !wide ? h(PinMark) : null,
  wide ? h('span', { className: 'bt-row-body' },
    h('span', { className: 'bt-row-name' }, h('span', { className: 'bt-row-title' }, room.name), pinned ? h(PinMark) : null, h(SidebarTaskPill, { active: taskCounts.active, waitingApproval: taskCounts.waitingApproval, queued: taskCounts.queued, onClick: openTasks })),
    approval ? h('span', { className: 'bt-row-preview bt-row-preview-wait' }, t('Waiting for your approval'))
      : workingLine ? h('span', { className: 'bt-row-preview' }, workingLine)
        : preview ? h('span', { className: 'bt-row-preview' }, preview) : null) : null,
  wide && approval && !active ? h('span', { className: 'bt-unread bt-unread-wait', 'aria-hidden': true })
    : wide && unread && !active ? h('span', { className: 'bt-unread', 'aria-hidden': true })
      : !wide && !active && (approval || unread) ? h('span', { className: `bt-dot${approval ? ' bt-dot-wait' : ''}`, 'aria-hidden': true }) : null)
}, sameRoomRow, 'RoomRow')

const agentSessionTitle = session => (session.title === '' ? t('New session') : session.title)

// One expanded DSH Agent Session row: title, relative stamp, rename field, and a
// context menu for rename/archive.
function AgentSessionRow({ session, agent, actions, renaming, index, onPage = false }) {
  const input = useRef(null)
  useLayoutEffect(() => {
    if (!renaming) return
    input.current?.focus()
    input.current?.select()
  }, [renaming])
  if (renaming) {
    const commit = (keep) => {
      const value = input.current?.value ?? ''
      if (!keep || value.trim() === '' || value.trim() === session.title) { actions.endAgentRename(); return }
      // The editor closes only after the rename landed; a failure keeps it open.
      void (async () => {
        try {
          await actions.renameAgentSession(agent.id, session.id, value)
          actions.endAgentRename()
        } catch (error) {
          actions.reportError(error, 'agent-rename')
        }
      })()
    }
    return h('div', { className: 'bt-agent-sub-row bt-agent-edit', style: { '--i': index } },
      h('input', {
        ref: input, defaultValue: session.title, 'aria-label': t('Rename'),
        onKeyDown: (event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') commit(true)
          else if (event.key === 'Escape') commit(false)
        },
        onBlur: () => commit(true),
      }))
  }
  return h('button', {
    type: 'button', className: 'bt-agent-sub-row', 'aria-current': session.active && !onPage ? 'page' : undefined, style: { '--i': index },
    onClick: () => actions.openAgentSession(session.id),
    onContextMenu: (event) => {
      event.preventDefault()
      event.stopPropagation()
      actions.openMenu({ kind: 'agent-session', id: session.id, agentId: agent.id, x: event.clientX, y: event.clientY })
    },
  },
  h('span', { className: 'bt-agent-sub-title' }, agentSessionTitle(session)),
  h('span', { className: 'bt-agent-sub-time' }, session.at > 0 ? relativeShort(session.at) : ''))
}

// The DSH Agent row: a plain dsh Session list lives in the Bot workspace, so it
// sits among the Bots with the harness's own whale mark.
function AgentRow({ agent, actions, useSessions, useSessionStatus, useUi, wide, marked, onPage = false }) {
  const info = useSessions(list => JSON.stringify(agent.sessions.map((id) => {
    const row = list.byId[id]
    return {
      id,
      // A blank Session's title is the workspace folder name; show the label instead.
      title: row?.blank === true ? '' : (row?.displayTitle ?? row?.title ?? ''),
      at: row?.updatedAt ?? 0,
      running: row?.running === true,
      active: (row?.retainedBy?.mainView ?? 0) > 0,
    }
  }).sort((a, b) => b.at - a.at)))
  const statusInfo = useSessionStatus(map => JSON.stringify(agent.sessions.map(id => ({
    id, running: map.get(id)?.running === true, unread: map.get(id)?.completionUnread === true,
  }))))
  const sessions = useMemo(() => {
    const statuses = Object.fromEntries(JSON.parse(statusInfo).map(entry => [entry.id, entry]))
    return JSON.parse(info).map(session => ({
      ...session,
      running: statuses[session.id]?.running ?? session.running,
      unread: statuses[session.id]?.unread ?? false,
    }))
  }, [info, statusInfo])
  const renaming = useUi(value => value.renameAgent)
  const active = sessions.some(session => session.active)
  const running = sessions.some(session => session.running)
  const unread = sessions.some(session => session.unread) || (marked && !active)
  useMarkedUnread(agent.id, active, marked, actions)
  const preview = sessions[0] === undefined ? t('New session') : agentSessionTitle(sessions[0])
  const label = ['DSH Agent', running ? t('Working') : '', unread ? t('Unread activity') : ''].filter(Boolean).join(', ')
  const open = active && wide
  return h('div', { className: 'bt-agent' },
    h('button', {
      type: 'button', className: 'bt-row', 'aria-label': label, 'aria-current': active && !onPage ? 'page' : undefined,
      'data-agent-id': agent.id, title: wide ? undefined : 'DSH Agent',
      onClick: () => actions.openAgent(agent.id),
      onContextMenu: (event) => { event.preventDefault(); actions.openMenu({ kind: 'agent', id: agent.id, x: event.clientX, y: event.clientY }) },
    },
    h('span', { className: `bt-agent-ava${running ? ' bt-run' : ''}` }, h(FishLogo, { size: wide ? 22 : 24 })),
    wide ? h('span', { className: 'bt-row-body' },
      h('span', { className: 'bt-row-name' }, 'DSH Agent'),
      preview ? h('span', { className: 'bt-row-preview' }, preview) : null) : null,
    wide && unread && !active ? h('span', { className: 'bt-unread', 'aria-hidden': true })
      : !wide && unread && !active ? h('span', { className: 'bt-dot', 'aria-hidden': true }) : null),
    // The rail has no Session list. Left in, its text is wider than the rail, so this wrapper
    // filled the rail and the 56px row sat at its left edge instead of the centre.
    wide ? h('div', { className: 'bt-agent-sub', 'data-open': open || undefined },
      h('div', { className: 'bt-agent-sub-in' },
        h('button', { type: 'button', className: 'bt-agent-sub-row bt-agent-new', style: { '--i': 0 }, onClick: () => { void actions.newAgentSession(agent.id).catch(error => actions.reportError(error, 'agent-session')) } },
          h(PlusIcon), h('span', { className: 'bt-agent-sub-title' }, t('New session'))),
        sessions.map((session, index) => h(AgentSessionRow, {
          key: session.id, session, agent, actions, index: index + 1, onPage,
          renaming: renaming === session.id,
        })))) : null)
}

function renderSidebarEntry(entry, rowProps, markedUnread) {
  return entry.kind === 'bot'
    ? h(BotRow, { key: entry.item.id, ...rowProps, bot: entry.item, marked: markedUnread[entry.item.id] === true })
    : entry.kind === 'room'
      ? h(RoomRow, { key: entry.item.id, ...rowProps, room: entry.item, marked: markedUnread[entry.item.id] === true })
      : h(AgentRow, { key: entry.item.id, ...rowProps, agent: entry.item, marked: markedUnread[entry.item.id] === true })
}

function useListGlide(listRef, layout, key) {
  const tops = useRef({ layout, map: new Map() })
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const next = new Map()
    const still = reducedMotion() || tops.current.layout !== layout
    for (const row of list.querySelectorAll('[data-bot-id],[data-room-id],[data-agent-id],[data-sec-id]')) {
      if (row.closest?.('[aria-hidden="true"]')) continue
      const id = row.dataset.secId ? `sec:${row.dataset.secId}` : (row.dataset.botId ?? row.dataset.roomId ?? row.dataset.agentId)
      // offsetTop ignores transforms, so a glide in flight does not skew the next one.
      const top = row.offsetTop
      next.set(id, top)
      const before = tops.current.map.get(id)
      if (!still && before !== undefined && Math.abs(before - top) > 0.5) {
        row.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], SPRING_GLIDE)
      }
    }
    tops.current = { layout, map: next }
  }, [layout, key])
}

// In the Bot view the left column is ours, drawn on <body> over the shell's
// collapsed sidebar: the open column or the avatar rail push the conversation
// over, the drawer floats above it. Its right edge drags the open width, and
// down to the rail.
function LeftColumn({ mode, width, onGrip, leaving, entering, children }) {
  return createPortal(h('div', { className: 'bt-leftcol', 'data-left': mode, 'data-entering': entering || undefined, 'data-leaving': leaving || undefined, 'aria-hidden': leaving || undefined, style: { width: `${width}px` } },
    children,
    h('div', { className: 'bt-leftcol-grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': t('Resize sidebar'), title: t('Resize sidebar'), onPointerDown: onGrip })), document.body)
}

// The top-left switch hides the whole column and brings it back. Under a
// Windows title bar it takes the shell's own place in the title band; elsewhere
// it shows only while the column is hidden, since the column's own top row
// carries it otherwise.
export function TitleToggle({ hidden, onToggle, doc = typeof document === 'undefined' ? null : document }) {
  if (!doc) return null
  // The open column's own top row carries the switch; this one only brings it back.
  if (!hidden) return null
  const titlebar = doc.documentElement.hasAttribute('data-windows-titlebar')
  const label = t('Expand sidebar')
  return createPortal(h('button', {
    type: 'button', className: titlebar ? 'bt-title-toggle' : 'bt-round bt-title-toggle', 'aria-label': label, title: label, onClick: onToggle,
  }, h(SidebarIcon)), doc.body)
}

// The Bot-API-down hint cannot send the user to Settings → Feedback: its
// diagnostics request needs the same API. What still works in this state is
// the last error this window recorded, and the engine's own startup output —
// its console, or the app's startup error box (#516). With no Bot team there is
// nothing to use on this surface, so the hint also offers the classic view.
const bootHint = () => {
  const last = clientErrors().at(-1)?.text
  return last === undefined
    ? t('The Bot team could not start. The engine’s startup output — its console, or the app’s startup error box — has the cause.')
    : t('The Bot team could not start. {error}. The engine’s startup output — its console, or the app’s startup error box — has the cause.', { error: last })
}

function BootFailed({ actions }) {
  return h('div', { className: 'bt-hint bt-boot-failed', role: 'alert' },
    h('div', null, bootHint()),
    typeof actions.setSurface === 'function'
      ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.setSurface('agent') }, t('Switch to classic Agent mode'))
      : null)
}

function TierLabel({ children, count }) {
  return h('div', { className: 'bt-tier-label' }, h('span', null, children), count === undefined ? null : h('span', { className: 'bt-tier-count' }, count))
}

// A lead and the professional Bots it owns: the row, its fold, and the children on a
// guide line. The fold is closed until the person opens it.
export function LeadBlock({ lead, pros, open, onToggle, rowProps, markedUnread, note }) {
  const kids = pinnedFirst(pros)
  return h('div', { className: 'bt-side-lead', 'data-open': open ? 'true' : 'false' },
    h(BotRow, { ...rowProps, bot: lead, grade: lead.grade, note, marked: markedUnread[lead.id] === true }),
    kids.length > 0
      ? h('button', {
        type: 'button', className: 'bt-side-lead-chev', 'aria-expanded': open, onClick: onToggle,
        'aria-label': t(open ? 'Collapse {name}' : 'Expand {name}', { name: lead.name }),
      }, h('span', { className: 'bt-side-count' }, kids.length), h(ChevronRightIcon))
      : null,
    h('div', { className: 'bt-side-kids', inert: open ? undefined : true, 'aria-hidden': open ? undefined : true },
      h('div', { className: 'bt-side-kids-in' }, kids.map(bot => h(BotRow, {
        key: bot.id, ...rowProps, bot, compact: true, grade: bot.grade, marked: markedUnread[bot.id] === true,
      })))))
}

export function TeamSidebar(props) {
  const { wide, useRoster, useUi, useSessions, actions } = props
  const listRef = useRef(null)
  const roster = useRoster(value => value)
  const usePanelInfo = props.usePanelInfo ?? (() => null)
  const activePanel = usePanelInfo(info => info?.activePanelId ?? null)
  const markedUnread = useUi(value => value.unread)
  const leftDrawer = useUi(value => value.leftDrawer === true)
  const details = useUi(value => value.details ?? null)
  const view = useUi(value => value.view ?? 'details')
  const panelYield = useUi(value => value.panelYield === true)
  const bootFailed = useUi(value => value.bootFailed === true)
  props.useRegistry(value => value)
  const frameSnap = props.useFrame ? props.useFrame(value => value) : { viewport: typeof window === 'undefined' ? 0 : window.innerWidth, sidebarWidth: FALLBACK_SIDEBAR_WIDTH, collapsedWidth: 0 }
  const pref = props.useSidebarPref ? props.useSidebarPref(value => value) : 'open'
  const layout = frameLayout({
    viewport: frameSnap.viewport, sidebarWidth: frameSnap.sidebarWidth,
    pref, drawer: leftDrawer,
    panel: details ? { view, yielded: panelYield } : null,
  })
  // A drag of the column's edge shows where it would land, live.
  const [drag, setDrag] = useState(null)
  const mode = drag?.left ?? layout.left
  // A hidden column stays mounted for its slide out; `shown` is the mode it last had.
  const [held, leaving] = useLinger(mode === 'hidden' ? null : mode, SPRING_SHAPE.duration)
  const shown = held ?? mode
  const firstColumn = useRef(true)
  useLayoutEffect(() => { if (shown === 'hidden') firstColumn.current = false }, [shown])
  const wideContent = shown !== 'rail'
  const main = roster.byId[roster.mainBotId]
  // The row of the conversation that is open now; a hidden Bot still shows while it
  // is the one being read.
  const activeSession = useSessions(list => {
    let found = ''
    for (const row of Object.values(list.byId ?? {})) if ((row?.retainedBy?.mainView ?? 0) > 0) found = row.id
    return found
  })
  const visibleBot = bot => bot.hidden !== true || currentPart(bot) === activeSession
  // The pyramid comes from the host's shared rules; archived Bots leave their tier and
  // are listed once at the end. Hidden Bots are not drawn, so they are not counted either.
  const pyramid = useMemo(() => {
    const layers = pyramidOf(roster)
    return {
      leads: layers.leads
        .map(layer => ({ lead: roster.byId[layer.id], pros: layer.bots.filter(bot => bot.archived !== true && visibleBot(bot)) }))
        .filter(layer => layer.lead !== undefined && layer.lead.archived !== true),
      direct: layers.direct.filter(bot => bot.archived !== true && visibleBot(bot)),
    }
  }, [roster, activeSession])
  const [openLeads, setOpenLeads] = useState({})
  const leadNotes = useLeadNotes(pyramid.leads.map(layer => layer.lead.id), actions, roster.revision)
  const leads = pinnedFirst(pyramid.leads, layer => layer.lead)
  const direct = pinnedFirst(pyramid.direct)
  const rooms = pinnedFirst(roster.rooms.filter(room => !room.hidden))
  const agents = pinnedFirst(roster.agents ?? [])
  const archived = pinnedFirst(roster.bots.filter(bot => bot.archived === true && bot.id !== roster.mainBotId && visibleBot(bot)))
  useListGlide(listRef, wideContent, Object.keys(openLeads).filter(id => openLeads[id] === true).join('|'))
  useLandOnMainBot(roster, useSessions, actions)
  useReportReady(roster.ready, roster)
  // Our column pushes the conversation over by what it takes beyond the shell's
  // collapsed track; a drawer floats over the rail's place, so it pushes as much
  // as the rail and the chat stays put when it opens or closes.
  const openWidth = drag?.width ?? frameSnap.sidebarWidth
  const ourWidth = shown === 'rail' ? RAIL_WIDTH : openWidth
  const pushed = mode === 'open' ? openWidth : mode === 'hidden' ? 0 : RAIL_WIDTH
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return
    chatRoom.setLeft(Math.max(0, pushed - (frameSnap.collapsedWidth ?? 0)))
  }, [pushed, frameSnap.collapsedWidth])
  useEffect(() => () => { if (typeof document !== 'undefined') chatRoom.setLeft(null) }, [])

  // The edge drag: live while the pointer moves, the column's new state on release.
  // Per frame the drag writes the column's own inline style and each conversation
  // column's inline margin — the same path the panel's resize takes — so nothing
  // re-renders or restyles the chat while the pointer moves. A render only happens
  // when the drag crosses the rail's snap line, and the spring (`data-folding`)
  // rides that switch alone: it comes off when the switch settles, so a drag that
  // keeps going afterwards follows the cursor frame by frame again.
  const settleTimer = useRef(0)
  const springTimer = useRef(0)
  useEffect(() => () => {
    clearTimeout(settleTimer.current)
    clearTimeout(springTimer.current)
  }, [])
  const startDrag = (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    clearTimeout(settleTimer.current)
    clearTimeout(springTimer.current)
    const grip = event.currentTarget
    const column = grip.parentElement
    // A re-grab can land while a previous spring still stands: the new drag owns
    // the column from here, so its fold state starts clean.
    delete column.dataset.folding
    grip.setPointerCapture?.(event.pointerId)
    chatRoom.hold(true)
    const columns = chatRoom.columns()
    for (const col of columns) col.style.setProperty('transition', 'none', 'important')
    const panes = [...document.querySelectorAll('.bt-pane')]
    const offLeft = frameSnap.collapsedWidth ?? 0
    let last = null
    let liveLeft = mode
    let done = false
    const write = (at) => {
      const width = at.left === 'rail' ? RAIL_WIDTH : at.width
      column.style.width = `${width}px`
      column.style.setProperty('--bt-lc-w', `${width}px`)
      const occupied = at.left === 'open' ? width : RAIL_WIDTH
      const push = Math.max(0, occupied - offLeft)
      for (const col of columns) col.style.setProperty('margin-left', `${push}px`, 'important')
      for (const pane of panes) pane.style.left = `${occupied}px`
    }
    // A snap crossing arms the spring for the switch's glide; the timer takes it
    // back off once the switch has had its duration.
    let springUntil = 0
    const springOff = () => {
      springUntil = 0
      delete column.dataset.folding
      for (const col of columns) col.style.setProperty('transition', 'none', 'important')
    }
    const springOn = () => {
      column.dataset.folding = ''
      for (const col of columns) col.style.setProperty('transition', `margin-left ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}`, 'important')
      springUntil = performance.now() + SPRING_SHAPE.duration
      clearTimeout(springTimer.current)
      springTimer.current = setTimeout(springOff, SPRING_SHAPE.duration)
    }
    const track = (x) => {
      last = dragColumn(x, window.innerWidth)
      if (last.left !== liveLeft) {
        liveLeft = last.left
        if (!reducedMotion()) springOn()
        setDrag(last)
      }
      write(last)
    }
    const onMove = (move) => track(move.clientX)
    // The rules and props take the landed geometry back over; while the fold's
    // spring still runs this waits it out so the landing does not snap. The
    // inline `width` stays: it is the landed geometry, and React writes its width
    // prop only when the value changes, so removing it would leave the edge at
    // its CSS fallback (57px on the rail).
    const finish = () => {
      clearTimeout(springTimer.current)
      if (column.isConnected && last !== null) chatRoom.setLeft(Math.max(0, (last.left === 'open' ? last.width : RAIL_WIDTH) - offLeft))
      for (const col of columns) { col.style.removeProperty('margin-left'); col.style.removeProperty('transition') }
      column.style.removeProperty('--bt-lc-w')
      delete column.dataset.folding
      chatRoom.hold(false)
    }
    const ends = ['pointerup', 'pointercancel', 'lostpointercapture']
    const onEnd = (end) => {
      if (done) return
      done = true
      if (end.type === 'pointerup') track(end.clientX)
      grip.removeEventListener('pointermove', onMove)
      for (const name of ends) grip.removeEventListener(name, onEnd)
      setDrag(null)
      if (last === null) { finish(); return }
      // The drag is the latest explicit gesture: it takes back a yielded panel's room.
      actions.setPanelYield?.(false)
      if (last.left === 'rail') { actions.setLeftDrawer?.(false); actions.setSidebarPref?.('rail') }
      else {
        actions.setSidebarWidth?.(last.width)
        actions.setSidebarPref?.('open')
        actions.setLeftDrawer?.(last.left === 'drawer')
      }
      if (springUntil === 0) finish()
      else settleTimer.current = setTimeout(finish, Math.max(0, springUntil - performance.now()) + 60)
    }
    grip.addEventListener('pointermove', onMove)
    for (const name of ends) grip.addEventListener(name, onEnd)
  }

  // In the Bot view the shell's own sidebar stays collapsed under our column. A
  // flip we did not ask for is the user's own switch gesture (the shell's button
  // or shortcut where it still reaches), unless the width just crossed the
  // shell's auto-collapse line, which re-applies the shell's own rule.
  const dsh = useRef(null)
  const requested = useRef(false)
  const collapseRetries = useRef(0)
  const retryScope = useRef({ wide, collapsed: frameSnap.collapsed })
  // The request mark always lapses on its own: a re-render before the shell's
  // flip must not leave it set, or the user's next switch would read as ours.
  // A lapse checks the shell again, since our flip and another one landing in
  // the same frame cancel out and no flip arrives to settle it.
  const requestLapse = useRef(0)
  const [lapsed, setLapsed] = useState(0)
  useEffect(() => () => clearTimeout(requestLapse.current), [])
  // The window's own resize event lands before the shell's next-frame measure,
  // so it dates a width change even while our frame source still holds the old one.
  const resizedAt = useRef(0)
  useEffect(() => {
    const onResize = () => { resizedAt.current = performance.now() }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const quiet = (on) => {
    // Our own collapse of the shell's sidebar lands at once: its slide would drag
    // the conversation across under our column.
    if (on) document.documentElement.setAttribute('data-bt-collapsing', '')
    else document.documentElement.removeAttribute('data-bt-collapsing')
  }
  useEffect(() => () => quiet(false), [])
  useLayoutEffect(() => {
    if (typeof document === 'undefined' || typeof actions.toggleSidebar !== 'function') return undefined
    const scope = retryScope.current
    if (scope.wide !== wide || scope.collapsed !== frameSnap.collapsed) {
      retryScope.current = { wide, collapsed: frameSnap.collapsed }
      collapseRetries.current = 0
    }
    const collapsed = dshCollapsed() ?? !wide
    const prev = dsh.current
    const viewport = window.innerWidth
    dsh.current = { collapsed, viewport }
    if (prev !== null && collapsed !== prev.collapsed) {
      if (requested.current) requested.current = false
      else if (!collapsed && userSidebarToggle({ before: prev, after: { collapsed, viewport }, sinceResize: performance.now() - resizedAt.current })) {
        toggleRef.current()
      }
    }
    if (collapsed) {
      clearTimeout(requestLapse.current)
      requested.current = false
      collapseRetries.current = 0
      quiet(false)
      return undefined
    }
    if (requested.current || collapseRetries.current >= MAX_COLLAPSE_RETRIES) return undefined
    collapseRetries.current += 1
    requested.current = true
    quiet(true)
    actions.toggleSidebar()
    clearTimeout(requestLapse.current)
    requestLapse.current = setTimeout(() => { requested.current = false; quiet(false); setLapsed(value => value + 1) }, 300)
    return undefined
  }, [wide, frameSnap.viewport, frameSnap.collapsed, lapsed])

  // The drawer closes on a row pick, on Escape and on a press outside it.
  useEscape(() => actions.setLeftDrawer?.(false), mode === 'drawer')
  useEffect(() => {
    if (mode !== 'drawer') return undefined
    const onDown = (event) => {
      if (event.target instanceof Element && event.target.closest('.bt-leftcol')) return
      actions.setLeftDrawer?.(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => { window.removeEventListener('mousedown', onDown) }
  }, [mode])

  const leftDrawerRef = useRef(leftDrawer)
  leftDrawerRef.current = leftDrawer
  const rowActions = useMemo(() => {
    const navigate = (open, id) => {
      const result = open(id)
      if (leftDrawerRef.current) actions.setLeftDrawer?.(false)
      return result
    }
    return {
      ...actions,
      openSession: id => navigate(actions.openSession, id),
      openAgent: id => navigate(actions.openAgent, id),
      openAgentSession: id => navigate(actions.openAgentSession, id),
      newAgentSession: id => navigate(actions.newAgentSession, id),
    }
  }, [actions])
  const rowProps = { roster, actions: rowActions, useSessions, useUi, useBotCompletions: props.useBotCompletions ?? useFalse, useSessionStatus: props.useSessionStatus, useSessionRetainInfo: props.useSessionRetainInfo, useActivity: props.useActivity, useWork: props.useWork, useComputer: props.useComputer, wide: wideContent, onPage: activePanel !== null }
  // Typing while the sidebar has focus starts a search.
  const typeToSearch = (event) => {
    if (event.defaultPrevented || event.key.length !== 1 || event.key === ' ' || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return
    if (event.target instanceof Element && event.target.closest('input,textarea,[contenteditable]')) return
    event.preventDefault()
    actions.openPalette(event.key)
  }
  // The switch (top-left button, the shortcut) hides the whole column or brings
  // back the one it hid.
  const onToggle = () => actions.toggleLeftHidden?.()
  // The shell's sidebar shortcut is caught on its way down, before the shell's
  // own listener on window sees it: left to the shell, it would expand the shell's
  // sidebar first and our sync would pull it back, a visible flash.
  const toggleRef = useRef(onToggle)
  toggleRef.current = onToggle
  useEffect(() => {
    const onKey = (event) => {
      if (event.defaultPrevented || event.isComposing || !pressesShellShortcut(event, 'sidebar.left.toggle')) return
      if (event.target instanceof Element && event.target.closest('.xterm')) return
      if (document.querySelector('[aria-modal="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      toggleRef.current()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])
  const mainRow = main ? h(BotRow, { ...rowProps, bot: main, marked: markedUnread[main.id] === true }) : roster.ready ? null : bootFailed ? h(BootFailed, { actions }) : h('div', { className: 'bt-hint' }, t('Setting up your Main Bot…'))
  const phoneButton = h('button', {
    type: 'button', className: 'bt-round', 'aria-label': t('Mobile remote'), title: t('Mobile remote'),
    'aria-current': activePanel === 'phone' ? 'page' : undefined, onClick: () => actions.selectPanel('phone'),
  }, h(PhoneIcon))
  const settingsButton = h('button', {
    type: 'button', className: 'bt-account', 'aria-label': t('Settings'), title: t('Settings'), onClick: () => actions.openSettings('overview'),
  }, h('span', { className: 'bt-you', 'aria-hidden': true }, h(GearIcon)))
  const top = wideContent
    ? h('div', { className: 'bt-side-top' },
        h('span', { className: 'bt-brand' }, h(BrandName)),
        h('button', { type: 'button', className: 'bt-round', 'aria-label': t('Search'), title: t('Search'), onClick: () => actions.openPalette() }, h(SearchIcon)),
        h('button', { type: 'button', className: 'bt-round bt-side-collapse', 'aria-label': t('Collapse sidebar'), title: t('Collapse sidebar'), onClick: onToggle }, h(SidebarIcon)))
    : h('div', { className: 'bt-rail-top' },
        h('button', { type: 'button', className: 'bt-round bt-side-collapse', 'aria-label': t('Collapse sidebar'), title: t('Collapse sidebar'), onClick: onToggle }, h(SidebarIcon)),
        mainRow,
        h(SideEntries, { rail: true, activePanel, actions }),
        h('span', { className: 'bt-rail-sep', 'aria-hidden': true }))
  // The foot: the account seat on the left, the phone and settings on the right.
  const foot = wideContent
    ? h('div', { className: 'bt-leftcol-foot' },
        h(AccountSeat, { actions, roster }),
        h('span', { className: 'bt-foot-spacer' }),
        h(UpdateButton, { useUpdate: props.useUpdate, actions, up: true }),
        phoneButton,
        settingsButton)
    : h('div', { className: 'bt-leftcol-foot bt-leftcol-foot-rail' },
        h(AccountSeat, { actions, roster }),
        phoneButton,
        settingsButton,
        h(UpdateButton, { useUpdate: props.useUpdate, actions, up: true }))
  const leadRows = leads.map(({ lead, pros }) => h(LeadBlock, {
    key: lead.id, lead, pros, open: openLeads[lead.id] === true, note: leadNotes[lead.id] ?? '',
    rowProps, markedUnread,
    onToggle: () => setOpenLeads(value => ({ ...value, [lead.id]: value[lead.id] !== true })),
  }))
  const directRows = direct.map(bot => h(BotRow, { key: bot.id, ...rowProps, bot, compact: true, grade: bot.grade, marked: markedUnread[bot.id] === true }))
  const railLeadRows = leads.map(({ lead }) => h(BotRow, { key: lead.id, ...rowProps, bot: lead, marked: markedUnread[lead.id] === true }))
  const roomRows = rooms.map(room => renderSidebarEntry({ kind: 'room', item: room }, rowProps, markedUnread))
  const agentRows = agents.map(agent => renderSidebarEntry({ kind: 'agent', item: agent }, rowProps, markedUnread))
  const archivedRows = archived.map(bot => h(BotRow, { key: bot.id, ...rowProps, bot, compact: true, marked: false }))
  const content = h('div', { className: wideContent ? 'bt-side' : 'bt-side bt-rail', onKeyDown: typeToSearch },
    top,
    wideContent ? mainRow : null,
    wideContent ? h(SideEntries, { activePanel, actions }) : null,
    wideContent && roster.readOnly ? h('div', { className: 'bt-hint bt-read-only', role: 'status' }, hostText(roster.readOnly)) : null,
    h('div', { ref: listRef, className: 'bt-list', role: 'region', 'aria-label': t('Bot list') },
      wideContent
        ? h(Fragment, null,
          h(TierLabel, { count: leads.length }, t('Leads')),
          leadRows,
          direct.length > 0 ? h(TierLabel, { count: direct.length }, t('Anbot direct')) : null,
          directRows,
          rooms.length > 0 ? h(TierLabel, { count: rooms.length }, t('Group chats')) : null,
          roomRows,
          agents.length > 0 ? h(TierLabel, { count: agents.length }, t('DSH Agents')) : null,
          agentRows,
          archived.length > 0 ? h(TierLabel, { count: archived.length }, t('Archived')) : null,
          archivedRows)
        : h(Fragment, null, railLeadRows, directRows, roomRows, agentRows)),
    foot)
  return h(Fragment, null,
    h(TitleToggle, { hidden: mode === 'hidden', onToggle }),
    shown === 'hidden' ? null : h(LeftColumn, { mode: shown, width: ourWidth, onGrip: startDrag, leaving, entering: !firstColumn.current }, content))
}

// The update button sits at the left column's foot, against the divider: a cloud
// while a newer Anbot — or a newer verified DSH — is available, then the install's
// progress and result. Its card has one row each for the bot and DSH, with their
// versions, the release notes link, and each row's own button.
function UpdateButton({ useUpdate, actions, up = false }) {
  const update = useUpdate(value => value)
  const [open, setOpen] = useState(false)
  const [shown, leaving] = useLinger(open, 120)
  const [box, setBox] = useState(null)
  const [error, setError] = useState('')
  const [dshError, setDshError] = useState('')
  const button = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const onDown = (event) => {
      if (event.target instanceof Element && (event.target.closest('.bt-update-pop') || button.current?.contains(event.target))) return
      setOpen(false)
    }
    const onKey = (event) => { if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) { event.stopPropagation(); setOpen(false); button.current?.focus() } }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true) }
  }, [open])
  const phase = update?.phase ?? 'idle'
  const dsh = update?.dsh
  const dshPhase = dsh?.phase ?? 'idle'
  const dshRow = showsDshRow(dsh, update?.app)
  // Hooks first: an update that turns visible after the sidebar mounted would
  // otherwise add hooks on a later render and crash the slot.
  const tick = useViewport(open)
  useLayoutEffect(() => {
    if (!open) return
    const rect = button.current?.getBoundingClientRect()
    if (rect) {
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 288))
      setBox(up ? { left, bottom: viewBottom() - rect.top + 5 } : { left, top: rect.bottom + 6 })
    }
  }, [open, tick, up])
  if (!update?.available && !dshRow && phase === 'idle' && dshPhase === 'idle') return null
  const cloudPhase = phase === 'installing' || dshPhase === 'installing' ? 'installing' : phase !== 'idle' ? phase : dshPhase
  const toggle = () => setOpen(value => !value)
  const start = () => {
    setError('')
    void actions.installUpdate().catch(failure => setError(hostText(failure?.message ?? String(failure))))
  }
  const startDsh = () => {
    setDshError('')
    void actions.installDshUpdate().catch(failure => setDshError(hostText(failure?.message ?? String(failure))))
  }
  const label = phase === 'installing' ? t('Updating Anbot…')
    : dshPhase === 'installing' ? t('Updating DSH…')
      : phase === 'installed' ? t('Anbot {version} is installed. Restart DSH to use it.', { version: update.installed ?? update.latest })
        : phase === 'updated' ? t('Anbot {version} is installed.', { version: update.installed ?? update.latest })
        : dshPhase === 'installed' ? t('Restart DSH to start using DSH {version}.', { version: dsh.installed ?? dsh.verified })
          : update?.available ? t('Anbot {version} is available', { version: update.latest })
            : t('DSH {version} is available', { version: dsh?.verified })
  const message = error || (phase === 'failed' ? update.error : '')
  const dshMessage = dshError || (dshPhase === 'failed' ? dsh?.error : '')
  const dshText = dshPhase === 'installed'
    ? t('Restart DSH to start using DSH {version}.', { version: dsh.installed ?? dsh.verified })
    : dsh?.available === false && dsh?.blockedBy
      ? t('Update Anbot {version} first.', { version: dsh.blockedBy })
      : t('You have {version}.', { version: dsh?.current })
  return h(Fragment, null,
    h('button', {
      ref: button, type: 'button', className: 'bt-round bt-update', 'data-phase': cloudPhase, 'aria-label': label, title: label,
      'aria-haspopup': 'dialog', 'aria-expanded': open, onClick: toggle,
    }, h(CloudDownloadIcon, { done: phase === 'installed' || phase === 'updated' }), phase === 'failed' || dshPhase === 'failed' ? h('span', { className: 'bt-update-dot', 'aria-hidden': true }) : null),
    shown && box ? createPortal(h('div', { className: 'bt-update-pop', role: 'dialog', 'aria-label': update?.available || phase !== 'idle' ? t('Anbot update') : t('DSH update'), style: box, 'data-up': up || undefined, 'data-leaving': leaving || undefined },
      update?.available || phase !== 'idle' ? h(Fragment, null,
        h('div', { className: 'bt-update-title' }, phase === 'installed' || phase === 'updated' ? t('Update installed') : t('Anbot {version}', { version: update.latest })),
        h('div', { className: 'bt-update-text' }, phase === 'installed'
          ? t('Restart DSH to start using Anbot {version}.', { version: update.installed ?? update.latest })
          : phase === 'updated' ? t('Anbot {version} is installed.', { version: update.installed ?? update.latest })
            : t('You have {version}.', { version: update.current })),
        message ? h('div', { className: 'bt-update-error', role: 'alert' }, t('The update did not finish: {reason}', { reason: message })) : null,
        h('div', { className: 'bt-update-actions' },
          update.notesUrl ? h('a', { className: 'bt-update-notes', href: update.notesUrl, target: '_blank', rel: 'noopener noreferrer' }, t("What's new")) : null,
          phase === 'installed' || phase === 'updated' ? null : h('button', {
            type: 'button', className: 'bt-update-go', disabled: phase === 'installing', onClick: start,
          }, phase === 'installing' ? t('Updating…') : phase === 'failed' ? t('Try again') : t('Update')))) : null,
      dshRow ? h('div', { className: 'bt-update-dsh' },
        h('div', { className: 'bt-update-title' }, t('DSH {version}', { version: dsh.verified })),
        h('div', { className: 'bt-update-text' }, dshText),
        dshMessage ? h('div', { className: 'bt-update-error', role: 'alert' }, t('The update did not finish: {reason}', { reason: dshMessage })) : null,
        h('div', { className: 'bt-update-actions' },
          dsh.kind === 'app' ? (dsh.available
            ? h('button', { type: 'button', className: 'bt-update-go', onClick: () => void actions.openAppUpdates(dsh.verified).catch(() => {}) }, t('Open updates'))
            : null)
            : !dsh.available && dshPhase === 'idle' ? null
              : dshPhase === 'installed' ? null
                : h('button', {
                  type: 'button', className: 'bt-update-go', disabled: dshPhase === 'installing', onClick: startDsh,
                }, dshPhase === 'installing' ? t('Updating…') : dshPhase === 'failed' ? t('Try again') : t('Update')))) : null), document.body) : null)
}

// Account seat of the Settings trigger: the visible label stays for assistive tech only.
export function YouAvatar() {
  return h('span', { className: 'bt-you-wrap' },
    h('span', { className: 'bt-you', 'aria-hidden': true }, h(GearIcon)),
    h('span', { style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' } }, t('Settings')))
}

let shellShortcuts = null

export function holdShellShortcuts(shortcuts) {
  shellShortcuts = shortcuts
  return () => { if (shellShortcuts === shortcuts) shellShortcuts = null }
}

// Whether a key press is the shell's current binding for one of its shortcuts.
function pressesShellShortcut(event, id) {
  const binding = shellShortcuts?.catalog.getSnapshot().find(row => row.id === id)?.binding
  if (!binding) return false
  const held = new Set(binding.modifiers)
  return event.code === binding.code && event.ctrlKey === held.has('control') && event.altKey === held.has('alt')
    && event.shiftKey === held.has('shift') && event.metaKey === held.has('meta')
}

// The seat the shell's settings launcher would draw: the same account menu as the
// column's foot, so both surfaces share one shape.
export function AccountLauncher({ seat = true, settingsOpen, actions, useRoster }) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (!seat) return undefined
    actions.seatAccount(true)
    return () => actions.seatAccount(false)
  }, [seat])
  const [box, setBox] = useState(null)
  const button = useRef(null)
  useEffect(() => { if (settingsOpen) setOpen(false) }, [settingsOpen])
  const tick = useViewport(open)
  const anchor = () => {
    const rect = button.current?.getBoundingClientRect()
    if (rect) setBox({ left: rect.left, bottom: viewBottom() - rect.top + 5 })
  }
  useLayoutEffect(() => { if (open) anchor() }, [open, tick])
  const close = () => { setOpen(false); button.current?.focus?.() }
  const toggle = () => { if (!open) anchor(); setOpen(value => !value) }
  const roster = (useRoster ?? (() => null))(value => value)
  return h(Fragment, null,
    h('button', { ref: button, type: 'button', className: 'bt-account', 'aria-label': t('Account'), 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: toggle },
      h('span', { className: 'bt-you', 'aria-hidden': true }, h(GearIcon))),
    open && box ? h(AccountMenu, { box, actions, roster, onClose: close, anchorRef: button }) : null)
}

// The desktop app keeps its main window hidden until the team interface has drawn
// the first state, and shows its failure page when that never comes. The report
// says where the Main Bot's avatar is when it wears the start window's whale: the
// start window hands that whale over at the top of its jump, and it glides onto
// the avatar here.
let readyReported = false
function useReportReady(drawn, roster) {
  useEffect(() => {
    if (!drawn || readyReported) return
    readyReported = true
    void Promise.resolve().then(() => {
      const app = globalThis.dsBotApp
      if (typeof app?.ready !== 'function') return undefined
      // The place is a nicety: whatever goes wrong measuring it, the report still goes.
      let place
      try { place = mainAvatarPlace(roster) } catch { place = undefined }
      if (place === undefined) return app.ready()
      const mainId = roster.mainBotId
      app.onHandoff?.((from) => { try { glideOnto(mainMarkOf(mainId), from) } catch (error) { quietly('handoff')(error) } })
      return app.ready(place)
    }).catch(quietly('app ready'))
  }, [drawn])
}

function mainMarkOf(id) {
  if (typeof document === 'undefined') return null
  const key = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id
  return document.querySelector(`.bt-side [data-bot-id="${key}"] .bt-mark`)
}

// The Main Bot's avatar in the team column, in CSS px of the page, with the page's size.
// Only the default look: a photo or another character would not match the start window's whale.
function mainAvatarPlace(roster) {
  const main = roster?.byId?.[roster.mainBotId]
  if (main === undefined || main.avatar?.image || typeof document === 'undefined') return undefined
  const look = lookOf(main)
  if (look.shape !== MAIN_LOOK.shape || look.color !== MAIN_LOOK.color) return undefined
  const mark = mainMarkOf(main.id)
  // Not the opacity: the column fades in as it first draws, which is when this is measured.
  if (!mark || mark.checkVisibility?.({ visibilityProperty: true }) === false) return undefined
  const box = restingBox(mark)
  const view = document.documentElement
  return { x: box.left, y: box.top, width: box.width, height: box.height, viewportWidth: globalThis.innerWidth ?? view.clientWidth, viewportHeight: globalThis.innerHeight ?? view.clientHeight }
}

// The avatar's box where the team column comes to rest. The column slides in when expanded
// (bt-leftcol-in, from off the left edge), and measured mid-slide the avatar would be
// outside the page and the whale would have nowhere to land; offsetLeft and offsetTop leave the
// slide's transform out.
function restingBox(mark) {
  const box = mark.getBoundingClientRect()
  const column = mark.closest?.('.bt-leftcol')
  if (!column) return box
  const now = column.getBoundingClientRect()
  const dx = column.offsetLeft - now.left
  const dy = column.offsetTop - now.top
  return { left: box.left + dx, top: box.top + dy, width: box.width, height: box.height }
}

// The whale the start window hands over (app/src/start-window.mjs): `from` is where it is on
// this page at the top of its jump. A copy of the avatar waits there for `hold` ms, while the two
// windows cross-fade, then glides onto the avatar in one compositor animation, so the jump does
// not stutter the way a window that resizes under it would. x and y ease differently, so the path
// bows upward; the avatar itself is hidden until the copy is on it, then gives a small bounce.
// Hidden by opacity, not visibility: the copy draws through the avatar's own masks (same ids),
// which a hidden avatar would stop drawing.
const GLIDE_MS = 460
function glideOnto(mark, from) {
  if (!mark || reducedMotion()) return
  const box = restingBox(mark)
  if (!box.width) return
  const outer = document.createElement('div')
  const inner = document.createElement('div')
  const copy = mark.cloneNode(true)
  copy.removeAttribute('data-live')
  Object.assign(outer.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, zIndex: '2147483647', pointerEvents: 'none' })
  Object.assign(inner.style, { width: '100%', height: '100%', transformOrigin: '0 0' })
  Object.assign(copy.style, { width: '100%', height: '100%' })
  copy.style.setProperty('--bt-ink-deepseek', getComputedStyle(mark).getPropertyValue('--bt-ink-deepseek'))
  inner.append(copy)
  outer.append(inner)
  outer.setAttribute('aria-hidden', 'true')
  document.body.append(outer)
  mark.style.opacity = '0'
  const timing = { delay: Math.max(0, Number(from.hold) || 0), duration: GLIDE_MS, fill: 'both' }
  outer.animate([{ transform: `translateX(${from.x - box.left}px)` }, { transform: 'none' }], { ...timing, easing: 'cubic-bezier(.45,0,.25,1)' })
  const glide = inner.animate([{ transform: `translateY(${from.y - box.top}px) scale(${from.size / box.width})` }, { transform: 'none' }], { ...timing, easing: 'cubic-bezier(.2,.65,.3,1)' })
  let landed = false
  const land = () => {
    if (landed) return
    landed = true
    outer.remove()
    mark.style.opacity = ''
    mark.animate([{ transform: 'scale(1.08, .92)' }, { transform: 'none' }], { duration: SPRING_POP.duration, easing: SPRING_POP.easing })
  }
  glide.finished.then(land, land)
  // A hidden page stops ticking animations: the avatar comes back regardless.
  setTimeout(land, timing.delay + GLIDE_MS + 500)
}

// Decides how the main view follows part switches and recovers from an empty/blank
// view. Returning a primitive key lets `useLandOnMainBot` depend on the actual landing
// target instead of re-firing on every unrelated roster poll.
export function landingPlan({ mainView, roster, isAgentSession, last }) {
  if (!roster.ready || !roster.mainBotId) return { kind: 'wait', key: 'wait', nextLast: last }
  const [id, blank] = mainView.split('|')
  const bot = id === '' ? undefined : roster.byId[id]
  if (bot !== undefined) {
    const target = currentPart(bot)
    const nextLast = { kind: 'bot', id: bot.id, botId: bot.id, sessionId: id }
    return target !== id
      ? { kind: 'follow-bot', id: bot.id, key: `follow-bot:${bot.id}:${id}:${target}`, nextLast }
      : { kind: 'stay', key: `stay-bot:${bot.id}:${id}`, nextLast }
  }
  const room = id === '' ? undefined : roster.roomsById[id]
  if (room !== undefined) {
    const target = room.sessionId ?? room.id
    const nextLast = { kind: 'room', id: room.id, roomId: room.id, sessionId: id }
    return target !== id
      ? { kind: 'follow-room', id: room.id, key: `follow-room:${room.id}:${id}:${target}`, nextLast }
      : { kind: 'stay', key: `stay-room:${room.id}:${id}`, nextLast }
  }
  // A DSH Agent Session, blank or not, is a real destination: it stays.
  if (id !== '' && ((isAgentSession?.(id) ?? roster.agentOf[id] !== undefined) || blank !== '1')) {
    return { kind: 'stay', key: `stay-other:${id}`, nextLast: null }
  }
  const lastOwner = last?.kind === 'room' ? roster.roomsById[last.id] : last ? roster.byId[last.botId ?? last.id] : undefined
  const lastTarget = lastOwner === undefined ? '' : (last.kind === 'room' ? (lastOwner.sessionId ?? lastOwner.id) : currentPart(lastOwner))
  return {
    kind: 'home',
    id: roster.mainBotId,
    last,
    delay: last ? 0 : 400,
    key: `home:${roster.mainBotId}:${last?.id ?? ''}:${last?.sessionId ?? ''}:${lastTarget}`,
    nextLast: last,
  }
}

// Opens the Main Bot whenever the main view holds no Bot conversation, the way
// The view always lands on a Bot rather than an empty New Session page.
// When a Bot's chat moves on to a fresh part, the shell clears the view of the part
// it archived; the chat then goes on in the Bot's current part instead.
function useLandOnMainBot(roster, useSessions, actions) {
  const mainView = useSessions((list) => {
    const row = Object.values(list.byId).find(session => (session?.retainedBy?.mainView ?? 0) > 0)
    return row ? `${row.id}|${row.blank ? 1 : 0}` : ''
  })
  const lastChat = useRef(null)
  const plan = landingPlan({ mainView, roster, isAgentSession: actions.isAgentSession, last: lastChat.current })
  const planRef = useRef(plan)
  planRef.current = plan
  useEffect(() => {
    const current = planRef.current
    lastChat.current = current.nextLast
    if (current.kind === 'follow-bot') {
      actions.landOn(current.id)
      return undefined
    }
    if (current.kind === 'follow-room') {
      actions.openSession(current.id)
      return undefined
    }
    if (current.kind !== 'home') return undefined
    const armedSeq = actions.navSeq?.()
    const timer = setTimeout(() => actions.landOn(current.id, current.last, armedSeq), current.delay)
    return () => clearTimeout(timer)
  }, [plan.key])
}

// The Plugins icon beside the foot's account gear: it opens the shell's plugin
// manager panel. Wherever that panel's navigation face is absent — such as a
// profile the peer may not list bundles in — nothing renders.
export function PluginsButton({ actions }) {
  if (!actions.hasPlugins?.()) return null
  return h('button', { type: 'button', className: 'bt-account', 'aria-label': t('Plugins'), title: t('Plugins'), onClick: () => actions.openPlugins() },
    h('span', { className: 'bt-you', 'aria-hidden': true }, h(PlugIcon)))
}

export function FooterAccount(props) {
  const seated = props.useUi(value => value.accountSeated === true)
  if (seated) return null
  return h('span', { className: 'bt-foot-account' }, h(AccountLauncher, { ...props, seat: false }))
}

// The only entry registered in every mode: in Agent mode the whole Bot surface is
// withdrawn, and this button in the shell's own footer is the way back.
export function BotReturn({ wide, useSurface, useRoster, actions }) {
  const mode = useSurface(value => value.mode)
  const ready = useRoster(value => value.ready)
  // Agent mode draws no team sidebar; there this button is the team interface.
  useReportReady(mode === 'agent' && ready)
  if (mode !== 'agent') return null
  const label = t('Back to Anbot')
  return h('button', { type: 'button', className: 'bt-return', 'aria-label': label, title: label, onClick: () => actions.setSurface('bot') },
    h(BrandTile, { size: 20 }),
    wide ? h('span', { className: 'bt-return-name' }, label) : null,
    wide ? h('span', { className: 'bt-return-swap', 'aria-hidden': true }, h(SwitchIcon)) : null)
}

// Agent mode has none of the shell-group styles, so the return button carries its own.
export const RETURN_CSS = `
.bt-return{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:36px;padding:0 14px;border:0;border-radius:999px;background:var(--bt-return-fill);color:inherit;font:inherit;font-size:14px;line-height:20px;cursor:pointer;transition:background-color .12s ease}
.bt-return:hover{background:var(--bt-return-fill-hover)}
.bt-return:active{transform:scale(.96)}
.bt-return .bt-mark{display:inline-flex;flex:none;line-height:0}
.bt-return .bt-mark svg{width:100%;height:100%;overflow:visible}
/* Shell styles carry --bt-ink-deepseek and Agent mode withdraws them; pin it here. */
.bt-return .bt-mark{--bt-ink-deepseek:#4D6BFE}
.bt-return-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-return-swap{display:inline-flex;flex:none;line-height:0;opacity:.55}
.bt-return-swap svg{width:16px;height:16px}
`

// The main brand seat renders the same bitmap slot as the rest of the team; the
// about and usage pages already use the raster BotMark.
function BrandTile({ size }) {
  return h('span', { className: 'bt-brand-whale', style: { width: size, height: size } },
    h('img', { className: 'bt-mark-img bt-mark-built', src: ANBOT_MARKS[MAIN_LOOK.shape].open, alt: '', draggable: false }))
}
export function BrandMark({ size = 24 }) {
  return h(BrandTile, { size })
}
export function BrandName() {
  return h('span', { style: { fontWeight: 600, fontSize: 14 } }, 'Anbot')
}

// With the whale holding the settings seat, the Bot row is just the account menu;
// FooterAccount only shows when the seat went to no one. The shell's footer classes
// are CSS-module names, so they match on their stems.
export const SIDEBAR_CSS = `
.bt-confirm{width:100%;max-width:260px;box-sizing:border-box;padding:10px 12px 12px;display:flex;flex-direction:column;gap:10px}
.bt-confirm-text{margin:0;font-size:13px;line-height:19px;color:var(--bt-ink-2)}
.bt-confirm-error{margin:0;font-size:12px;line-height:17px;color:var(--bt-danger);overflow-wrap:anywhere}
.bt-confirm-row{display:flex;justify-content:flex-end;gap:8px}
.bt-menu .bt-confirm button{width:auto;min-height:0}
.bt-confirm-go{height:28px;padding:0 14px;border:0;border-radius:999px;background:var(--bt-accent);color:var(--bt-accent-ink);font:inherit;font-size:13px;font-weight:500;cursor:pointer;transition:opacity .12s ease}
.bt-confirm-go:hover:not(:disabled){opacity:.9}
.bt-confirm-go:disabled{opacity:.6;cursor:default}
.bt-side-top .bt-brand{cursor:default;padding-left:6px}
.bt-side-top .bt-brand:hover{background:none}
.bt-brand .bt-mark{flex:none}
.bt-pin{flex:none;display:inline-flex;color:var(--bt-ink-3)}
.bt-rail .bt-row{position:relative}
.bt-rail .bt-pin{position:absolute;top:1px;left:calc(50% + 14px)}
.bt-side .bt-read-only{margin:4px 8px 6px;padding:8px 10px;border-radius:10px;background:var(--bt-hover);font-size:12px;line-height:1.45;text-align:left}
[class*="_footArea"]:has(.bt-foot-account){grid-template-columns:auto minmax(0,1fr) auto;column-gap:6px}
[class*="_footArea"]>[class*="_footerActions"]>div>.bt-foot-account{grid-column:1;order:1;display:inline-flex}
[class*="_footArea"]:has(.bt-foot-account)>[class*="_settingsArea"]{grid-column:3}
[class*="_footArea"]:has(.bt-foot-account)>[class*="_settingsArea"] button[class*="_trigger"] [class*="_label"]{display:none!important}
/* The update cloud closes the left column's foot: settings and plugins stay left,
   the cloud kisses the divider. */
.bt-leftcol-foot>.bt-update{margin-left:auto;margin-right:-8px}
.bt-leftcol-foot-rail>.bt-update{margin:0}

/* The update cloud springs in when a newer Anbot shows up; its arrow drops in a
   loop while the install runs. */
.bt-round.bt-update{position:relative;color:var(--bt-accent,#4D6BFE);animation:bt-update-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-round.bt-update svg{width:17px;height:17px}
.bt-round.bt-update[data-phase=installed]{color:var(--bt-ink-2)}
@keyframes bt-update-in{from{opacity:0;transform:scale(.6);filter:var(--bt-fx-blur-4,blur(4px))}}
.bt-update[data-phase=installing] .bt-cloud-arrow{animation:bt-cloud-drop 1.1s cubic-bezier(.45,0,.55,1) infinite}
@keyframes bt-cloud-drop{0%{transform:translateY(-3px);opacity:0}35%{opacity:1}70%{transform:translateY(1px);opacity:1}100%{transform:translateY(2px);opacity:0}}
.bt-update-dot{position:absolute;top:6px;right:6px;width:7px;height:7px;border-radius:50%;background:#E5484D;box-shadow:0 0 0 1.5px var(--bt-sidebar)}
.bt-update-pop{position:fixed;z-index:60;width:280px;padding:14px 14px 12px;border-radius:16px;background:var(--bt-glass-bg);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);border:.5px solid var(--bt-glass-rim);box-shadow:var(--bt-glass-shadow);color:var(--bt-ink);box-sizing:border-box;transform-origin:top left;font-family:var(--bt-font);animation:bt-update-pop ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing};max-height:calc(100dvh - 24px);overflow:auto}
.bt-update-pop[data-up=true]{transform-origin:bottom left}
.bt-update-pop[data-leaving]{animation:bt-pop-out .12s cubic-bezier(.4,0,1,1) forwards;pointer-events:none}
@keyframes bt-update-pop{from{opacity:0;transform:scale(.96);filter:var(--bt-fx-blur-4,blur(4px))}}
.bt-update-title{font-size:14px;line-height:20px;font-weight:600}
.bt-update-text{margin-top:2px;font-size:12px;line-height:18px;color:var(--bt-ink-2)}
.bt-update-error{margin-top:8px;font-size:12px;line-height:17px;color:var(--bt-danger);overflow-wrap:anywhere;max-height:90px;overflow:auto}
.bt-update-actions{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:12px}
.bt-update-notes{margin-right:auto;font-size:12px;color:var(--bt-ink-2);text-decoration:none}
.bt-update-notes:hover{color:var(--bt-ink);text-decoration:underline}
.bt-update-go{height:30px;padding:0 14px;border:0;border-radius:999px;background:var(--bt-accent,#4D6BFE);color:var(--bt-accent-ink,#fff);font:inherit;font-size:13px;font-weight:500;cursor:pointer;transition:opacity .12s ease,transform .12s ease}
.bt-update-go:hover:not(:disabled){opacity:.9}
.bt-update-go:active:not(:disabled){transform:scale(.96)}
.bt-update-go:disabled{opacity:.6;cursor:default}
.bt-update-dsh:not(:first-child){margin-top:12px;padding-top:12px;border-top:.5px solid var(--bt-line-2)}
@media (prefers-reduced-motion:reduce){.bt-round.bt-update,.bt-update-pop,.bt-update .bt-cloud-arrow{animation:none}}

/* The DSH Agent row and its expanding Session list. The black whale is the
   harness's own mark, so the row reads as "plain dsh" next to the Bot marks. */
.bt-agent-ava{flex:none;width:36px;height:36px;border-radius:50%;corner-shape:round;display:inline-flex;align-items:center;justify-content:center;background:var(--bt-hover);color:var(--bt-ink)}
.bt-agent-ava.bt-run{animation:bt-agent-pulse 1.4s ease-in-out infinite}
@keyframes bt-agent-pulse{0%,100%{opacity:1}50%{opacity:.55}}
.bt-agent-sub{display:grid;grid-template-rows:0fr;transition:grid-template-rows ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-agent-sub[data-open]{grid-template-rows:1fr}
.bt-agent-sub-in{overflow:hidden;min-height:0;margin-left:44px}
.bt-agent-sub-row{display:flex;align-items:center;gap:8px;width:100%;padding:5px 10px 5px 8px;border:0;border-radius:8px;background:none;color:var(--bt-ink-2);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}
.bt-agent-sub-row:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-agent-sub-row[aria-current=page]{background:var(--bt-hover);color:var(--bt-ink);font-weight:500}
/* .bt-agent-sub-in clips for the expand animation and the rows touch its edges, so the ring goes inside. */
.bt-agent-sub-row:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-agent-sub-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-agent-sub-time{flex:none;font-size:11px;color:var(--bt-ink-3)}
.bt-agent-new{color:var(--bt-ink-3)}
.bt-agent-new svg{width:14px;height:14px;flex:none}
.bt-agent-edit{padding:3px 10px 3px 4px}
.bt-agent-edit input{width:100%;border:0;border-radius:6px;background:var(--bt-hover);color:var(--bt-ink);font:inherit;font-size:13px;line-height:20px;padding:2px 8px;outline:none;box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-agent-sub[data-open] .bt-agent-sub-row{animation:bt-agent-row-in .24s ease both;animation-delay:calc(var(--i, 0)*30ms)}
@keyframes bt-agent-row-in{from{opacity:0;filter:var(--bt-fx-blur-4,blur(4px))}to{opacity:1;filter:none}}
@media (prefers-reduced-motion:reduce){.bt-agent-sub{transition:none}.bt-agent-sub .bt-agent-sub-row{animation:none}}

/* The pyramid column: tier labels, a lead's fold, compact rows, and the foot's account seat. */
.bt-tier-label{display:flex;align-items:center;gap:8px;height:26px;margin-top:4px;padding:0 10px 0 8px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500;letter-spacing:.01em}
.bt-tier-label .bt-tier-count{margin-left:auto}
.bt-tier-count{color:var(--bt-ink-2);font-size:11px;line-height:14px;font-variant-numeric:tabular-nums}
.bt-side-lead{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center}
.bt-side-lead-chev{display:inline-flex;align-items:center;gap:2px;height:28px;margin-right:2px;padding:0 4px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-side-lead-chev:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-side-lead-chev:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-side-lead-chev svg{width:12px;height:12px;transform:rotate(90deg);transition:transform .4s cubic-bezier(.2,0,0,1)}
.bt-side-lead-chev[aria-expanded=true] svg{transform:rotate(-90deg)}
.bt-side-kids{grid-column:1/-1;display:grid;grid-template-rows:1fr;transition:grid-template-rows .4s cubic-bezier(.2,0,0,1)}
.bt-side-lead[data-open=false] .bt-side-kids{grid-template-rows:0fr}
.bt-side-kids-in{position:relative;min-height:0;overflow:hidden;display:flex;flex-direction:column;gap:2px;margin-left:22px;padding-left:10px}
.bt-side-kids-in::before{content:"";position:absolute;left:0;top:0;bottom:12px;width:1px;background:var(--bt-line)}
.bt-row-compact{min-height:40px;padding:4px 8px}
.bt-row-compact .bt-row-name{font-size:13px;line-height:18px}
.bt-row-compact .bt-row-preview{font-size:12px;line-height:16px}
.bt-grade{display:grid;place-items:center;flex:none;width:18px;height:18px;margin-right:2px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--bt-ink);color:var(--bt-ink);font-size:11px;line-height:1;font-weight:600;font-variant-numeric:tabular-nums}
.bt-grade[data-g=E],.bt-grade[data-g=D],.bt-grade[data-g=C]{box-shadow:inset 0 0 0 1.5px var(--bt-ink-2);color:var(--bt-ink-2)}
.bt-grade[data-g=F]{box-shadow:inset 0 0 0 1.5px var(--bt-line-2);color:var(--bt-ink-2)}
.bt-account-seat{display:inline-flex;align-items:center;gap:8px;min-width:0;height:36px;padding:0 10px 0 4px;border:0;border-radius:999px;background:transparent;color:var(--bt-ink);font:inherit;cursor:pointer;transition:background-color .12s ease}
.bt-account-seat:hover{background:var(--bt-hover)}
.bt-account-face{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;corner-shape:round;background:var(--bt-bubble);color:var(--bt-ink-2)}
.bt-account-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px;font-weight:500}
.bt-foot-spacer{flex:1}
.bt-leftcol-foot-rail{flex-direction:column;gap:8px}
.bt-leftcol-foot .bt-account-seat[aria-current=page]{background:var(--bt-active)}
.bt-side .bt-round[aria-current=page]{background:var(--bt-active)}
/* Fixed entries: one page of the main area each; a module page lights workbench. */
.bt-side-entry{display:flex;align-items:center;gap:8px;min-height:36px;margin:4px 0 0;padding:4px 6px;border:0;border-radius:10px;background:transparent;color:var(--bt-ink);font-family:inherit;text-align:left;cursor:pointer;width:100%;box-sizing:border-box;transition:background-color .12s ease}
.bt-side-entry:hover{background:var(--bt-hover)}
.bt-side-entry[aria-current=page]{background:var(--bt-active)}
.bt-side-entry:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-side-entry-ic{display:grid;place-items:center;flex:none;width:24px;height:24px;border-radius:50%;background:var(--bt-hover);color:var(--bt-ink-2)}
.bt-side-entry-ic svg{width:15px;height:15px}
.bt-side-entry-label{min-width:0;font-size:14px;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-side-entry[aria-current=page] .bt-side-entry-label{font-weight:500}
.bt-side-entry.rail{width:36px;height:36px;min-height:0;justify-content:center;border:1px solid var(--bt-line);background:var(--bt-main);color:var(--bt-ink)}
.bt-side-entry.rail:hover{background:var(--bt-hover)}
.bt-side-entry.rail[aria-current=page]{background:var(--bt-active)}
.bt-side-entry.rail .bt-side-entry-ic{width:auto;height:auto;background:none;color:inherit}
.bt-side-entry.rail .bt-side-entry-ic svg{width:18px;height:18px}
@media (prefers-reduced-motion:reduce){.bt-side-kids,.bt-side-lead-chev svg{transition:none}}

/* Menu bits other menus still use. */
.bt-menu-sub-head{padding:4px 8px 2px;font-size:11px;line-height:16px;font-weight:600;color:var(--bt-ink-3);user-select:none}
.bt-menu-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;text-align:left}
.bt-menu-hint{margin-left:auto;font-size:11px;line-height:16px;color:var(--bt-ink-3);flex:none}
.bt-menu-check{margin-left:auto;color:var(--bt-accent);display:inline-flex;flex:none}
@media (prefers-reduced-motion:reduce){.bt-agent-ava.bt-run{animation:none}}
`
