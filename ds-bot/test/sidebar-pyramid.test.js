import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

// The column's components run as plain functions over a small React stand-in, as the
// other sidebar tests do; state slots persist between renders so a fold can be opened.
const { outputFiles } = await build({
  stdin: {
    contents: "export { TeamSidebar, LeadBlock, BotRow } from './src/client/sidebar.js'\nexport { SIDE_ENTRIES, sideEntries, panelForEntry } from './src/client/side-entries.js'",
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
let slots = []
let cursor = 0
let rerender = null
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useEffect() {}, useLayoutEffect() {},
  useState(initial) {
    const i = cursor++
    if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
    const slot = slots[i]
    return [slot.value, (next) => {
      slot.value = typeof next === 'function' ? next(slot.value) : next
      rerender?.()
    }]
  },
  useRef(initial) {
    const i = cursor++
    if (!(i in slots)) slots[i] = { value: { current: initial } }
    return slots[i].value
  },
  useMemo: make => make(), useId: () => 'id',
}
const module = { exports: {} }
const window = { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} }
class Element { static [Symbol.hasInstance]() { return true } }
const document = { body: {}, documentElement: { hasAttribute: () => false }, addEventListener() {}, removeEventListener() {}, querySelector: () => null }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, window, document, Element,
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { TeamSidebar, LeadBlock, BotRow, SIDE_ENTRIES, sideEntries, panelForEntry } = module.exports

const walk = (node, match, out = []) => {
  if (Array.isArray(node)) { node.forEach(child => walk(child, match, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  walk(node.props?.children, match, out)
  return out
}
const classes = node => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
// SideEntries is a component; render it to reach its rows, the way the column's own slot does.
const entriesOf = tree => walk(tree, node => node.type?.name === 'SideEntries').flatMap(node => node.type(node.props))
const textOf = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}

const calls = []
const actions = {
  ...Object.fromEntries(['openSession', 'openAgent', 'openAgentSession', 'newAgentSession', 'openMenu', 'clearUnread', 'toggleSidebar', 'setLeftDrawer', 'setPanelYield', 'reportError', 'seatAccount'].map(name => [name, () => {}])),
  openPalette: query => calls.push(['palette', query]),
  openSettings: page => calls.push(['settings', page]),
  openPlugins: () => calls.push(['plugins']),
  selectPanel: id => calls.push(['panel', id]),
  toggleLeftHidden: () => calls.push(['hidden']),
  openTeamActivity: () => calls.push(['activity']),
  setSurface: mode => calls.push(['surface', mode]),
  signInEntry: () => null,
  accountT: () => key => key,
}

function team() {
  const anbot = { id: 'anbot', name: 'Anbot', sessionId: 'anbot', createdAt: 1 }
  const chef = { id: 'chef', name: 'Chef', role: 'Lead', sessionId: 'chef', createdAt: 2, grade: 'A' }
  const astro = { id: 'astro', name: 'Astro', sessionId: 'astro', createdAt: 3 }
  const painter = { id: 'painter', name: 'Painter', sessionId: 'painter', createdAt: 4, managers: ['chef'], grade: 'B' }
  const steno = { id: 'steno', name: 'Steno', sessionId: 'steno', createdAt: 5, managers: ['chef', 'astro'], grade: 'C' }
  const writer = { id: 'writer', name: 'Writer', sessionId: 'writer', createdAt: 6 }
  const old = { id: 'old', name: 'Old', sessionId: 'old', createdAt: 7, createdBy: 'ghost' }
  const archived = { id: 'gone', name: 'Gone', sessionId: 'gone', createdAt: 8, archived: true, managers: ['chef'], grade: 'F' }
  const room = { id: 'room', name: 'Team room', sessionId: 'room', createdAt: 9 }
  const agent = { id: 'agent', sessions: ['session'], createdAt: 10 }
  const bots = [anbot, chef, astro, painter, steno, writer, old, archived]
  const rooms = [room]
  const agents = [agent]
  return {
    roster: {
      mainBotId: 'anbot', mainBotIds: ['anbot', 'chef', 'astro'], bots, rooms, agents,
      byId: Object.fromEntries(bots.map(bot => [bot.id, bot]), { ghost: { id: 'ghost', name: 'Ghost' } }),
      roomsById: { room }, agentsById: { agent }, exchangeTurns: {}, questions: {}, views: {}, learning: {},
      prefs: { layout: 'bubble' }, ready: true,
    },
    ids: { chef, painter, steno, writer, old, archived },
  }
}

function render({ pref = 'open', panel = null, update = {}, roster: given, active = '' } = {}) {
  const { roster } = given ? { roster: given } : team()
  const sessions = active === ''
    ? { ids: [], byId: {} }
    : { ids: [active], byId: { [active]: { id: active, retainedBy: { mainView: 1 } } } }
  const renderTree = () => {
    cursor = 0
    return TeamSidebar({
      actions,
      useSidebarPref: pick => pick(pref),
      usePanelInfo: pick => pick({ activePanelId: panel }),
      useRoster: pick => pick(roster), useUi: pick => pick({ unread: {} }), useRegistry: pick => pick({}),
      useSessions: pick => pick(sessions),
      useSessionStatus: pick => pick(new Map()),
      useSessionRetainInfo: (id, pick) => {
        const info = id === active ? { retainedBy: { mainView: 1 } } : null
        return pick ? pick(info) : info
      },
      useActivity: pick => pick({}),
      useWork: pick => pick({ waiting: {}, rooms: {}, approvals: [] }),
      useComputer: pick => pick({ asks: {} }),
      useUpdate: pick => pick(update),
    })
  }
  rerender = () => {}
  const tree = renderTree()
  rerender = renderTree
  return { tree, roster, render: renderTree }
}

const rowProps = roster => ({
  roster, actions, wide: true,
  useSessions: pick => pick({ ids: [], byId: {} }),
  useBotCompletions: pick => pick({}),
  useSessionStatus: pick => pick(new Map()),
  useSessionRetainInfo: () => null,
  useActivity: pick => pick({}),
  useWork: pick => pick({ waiting: {}, rooms: {}, approvals: [] }),
  useComputer: pick => pick({ asks: {} }),
})

test('the wide column runs Anbot, the fixed entries, then the tiers with counts', () => {
  const { tree } = render({ panel: 'schedules' })
  const top = walk(tree, node => classes(node).includes('bt-side-top'))[0]
  assert.ok(top)
  // Brand, search and collapse only: no New section and no New… button.
  assert.equal(walk(top, node => node.type === 'button').length, 2)
  assert.equal(walk(top, node => node.type === 'button' && classes(node).includes('bt-round')).length, 2)
  const mainNode = walk(tree, node => node.type?.name === 'BotRow' && node.props.bot.id === 'anbot')[0]
  assert.ok(mainNode)
  const tile = walk(mainNode.type(mainNode.props), node => classes(node).includes('bt-tile'))[0]
  const list = walk(tree, node => classes(node).includes('bt-list'))[0]
  assert.ok(tile && list)
  // The card and the fixed entries stay above the scrolling list.
  assert.equal(walk(list, node => node.type?.name === 'BotRow' && node.props.bot.id === 'anbot').length, 0)
  const entryNodes = entriesOf(tree)
  assert.equal(entryNodes.length, SIDE_ENTRIES.length)
  assert.deepEqual(JSON.parse(JSON.stringify(entryNodes.map(node => node.props.label).map(textOf))), JSON.parse(JSON.stringify(sideEntries('schedules', actions).map(entry => entry.label))))
  assert.deepEqual(JSON.parse(JSON.stringify(entryNodes.map(node => node.props.active))), [false, true, false])
  assert.equal(textOf(entryNodes[0].props.label), 'Workbench')
  assert.equal(textOf(entryNodes[1].props.label), 'Automation')
  assert.equal(textOf(entryNodes[2].props.label), 'Plugins')
  const tiers = walk(tree, node => node.type?.name === 'TierLabel')
  assert.deepEqual(JSON.parse(JSON.stringify(tiers.map(node => textOf(node.props.children)))), ['Leads', 'Anbot direct', 'Group chats', 'DSH Agents', 'Archived'])
  assert.deepEqual(JSON.parse(JSON.stringify(tiers.map(node => node.props.count))), [2, 2, 1, 1, 1])
})

test('the entries table is the only source of fixed entries', () => {
  const { tree } = render()
  const rendered = entriesOf(tree).map(node => textOf(node.props.label))
  assert.equal(rendered.length, SIDE_ENTRIES.length)
  assert.deepEqual(JSON.parse(JSON.stringify(rendered)), JSON.parse(JSON.stringify(SIDE_ENTRIES.map(entry => entry.label))))
  assert.equal(panelForEntry('module:desk'), 'workbench')
  const moduleSide = sideEntries('module:desk', actions)
  assert.deepEqual(JSON.parse(JSON.stringify(moduleSide.map(entry => entry.active))), JSON.parse(JSON.stringify(moduleSide.map(entry => entry.id === 'workbench'))))
})

test('a main panel leaves exactly one current entry in the column', () => {
  const currentOf = (tree) => {
    const entries = entriesOf(tree).map(node => node.type(node.props))
    const rows = walk(tree, node => node.type?.name === 'BotRow' || node.type?.name === 'RoomRow').map(node => node.type(node.props))
    return [...rows, ...entries].flatMap(node => (node.props?.['aria-current'] === 'page'
      ? [node]
      : walk(node, child => child.props?.['aria-current'] === 'page')))
  }
  const panel = currentOf(render({ panel: 'workbench', active: 'anbot' }).tree)
  assert.equal(panel.length, 1)
  assert.equal(textOf(panel[0]), 'Workbench')
  const chat = currentOf(render({ panel: null, active: 'anbot' }).tree)
  assert.equal(chat.length, 1)
  assert.equal(chat[0].props['data-bot-id'], 'anbot')
})

test('leads fold their professional Bots closed, and the chevron opens them', () => {
  const { tree, render: again } = render()
  const leads = walk(tree, node => node.type?.name === 'LeadBlock')
  assert.deepEqual(JSON.parse(JSON.stringify(leads.map(node => node.props.lead.id))), ['chef', 'astro'])
  assert.deepEqual(JSON.parse(JSON.stringify(leads[0].props.pros.map(bot => bot.id))), ['painter', 'steno'])
  assert.equal(leads[0].props.open, false)
  assert.equal(leads[0].props.note, '')
  const closed = LeadBlock(leads[0].props)
  const kids = walk(closed, node => classes(node).includes('bt-side-kids'))[0]
  assert.equal(kids.props.inert, true)
  assert.equal(kids.props['aria-hidden'], true)
  const chev = walk(closed, node => classes(node).includes('bt-side-lead-chev'))[0]
  assert.equal(textOf(chev.props.children[0]), '2')
  chev.props.onClick()
  const openTree = again()
  const openLead = walk(openTree, node => node.type?.name === 'LeadBlock' && node.props.lead.id === 'chef')[0]
  assert.equal(openLead.props.open, true)
  const openKids = walk(LeadBlock(openLead.props), node => classes(node).includes('bt-side-kids'))[0]
  assert.equal(openKids.props.inert, undefined)
  assert.equal(openKids.props['aria-hidden'], undefined)
})

test('Anbot direct lists unassigned professional Bots; archived Bots are only in Archived', () => {
  const { tree } = render()
  const direct = walk(tree, node => node.type?.name === 'BotRow' && node.props.compact === true && node.props.bot.archived !== true)
  const directIds = direct.map(node => node.props.bot.id)
  assert.ok(directIds.includes('writer') && directIds.includes('old'))
  assert.equal(direct.some(node => node.props.bot.id === 'gone'), false)
  const gone = walk(tree, node => node.props?.bot?.id === 'gone' && node.type?.name === 'BotRow')[0]
  assert.ok(gone)
  assert.equal(gone.props.compact, true)
  assert.equal(gone.props.grade, undefined)
  const chefBlock = walk(tree, node => node.type?.name === 'LeadBlock' && node.props.lead.id === 'chef')[0]
  assert.equal(chefBlock.props.pros.some(bot => bot.id === 'gone'), false)
})

test('compact rows carry a 26px avatar, a grade, a chain mark, and a note', () => {
  const { roster, ids } = team()
  const props = rowProps(roster)
  const painted = BotRow({ ...props, bot: ids.painter, compact: true, grade: 'B', note: '2 routes · 1 working' })
  assert.deepEqual(classes(painted), ['bt-row', 'bt-row-compact'])
  const [avatar] = walk(painted, node => node.type?.name === 'BotAvatar')
  assert.equal(avatar.props.size, 26)
  const [grade] = walk(painted, node => classes(node).includes('bt-grade'))
  assert.equal(textOf(grade), 'B')
  assert.equal(grade.props['data-g'], 'B')
  // painter has one manager, so no chain; steno has two.
  assert.equal(walk(painted, node => node.props?.title === 'Managed by several leads').length, 0)
  const steno = BotRow({ ...props, bot: ids.steno, compact: true, grade: 'C' })
  assert.ok(walk(steno, node => node.props?.title === 'Managed by several leads')[0])
  assert.equal(textOf(walk(painted, node => classes(node).includes('bt-row-preview'))[0]), '2 routes · 1 working')
  const plain = BotRow({ ...props, bot: ids.writer })
  assert.equal(walk(plain, node => classes(node).includes('bt-grade')).length, 0)
})

test('hidden professional Bots are not drawn, counted, or archived unless they are open', () => {
  const anbot = { id: 'anbot', name: 'Anbot', createdAt: 1 }
  const chef = { id: 'chef', name: 'Chef', createdAt: 2 }
  const painter = { id: 'painter', name: 'Painter', sessionId: 'painter', createdAt: 3, managers: ['chef'] }
  const ghost = { id: 'ghost', name: 'Ghost', sessionId: 'ghost', createdAt: 4, hidden: true, managers: ['chef'] }
  const writer = { id: 'writer', name: 'Writer', sessionId: 'writer', createdAt: 5 }
  const whisper = { id: 'whisper', name: 'Whisper', sessionId: 'whisper', createdAt: 6, hidden: true }
  const gone = { id: 'gone', name: 'Gone', sessionId: 'gone', createdAt: 7, archived: true }
  const vault = { id: 'vault', name: 'Vault', sessionId: 'vault', createdAt: 8, archived: true, hidden: true }
  const bots = [anbot, chef, painter, ghost, writer, whisper, gone, vault]
  const roster = {
    mainBotId: 'anbot', mainBotIds: ['anbot', 'chef'], bots, rooms: [], agents: [],
    byId: Object.fromEntries(bots.map(bot => [bot.id, bot])), roomsById: {}, agentsById: {},
    exchangeTurns: {}, ready: true, revision: 4,
  }
  const closed = render({ roster }).tree
  const chefBlock = walk(closed, node => node.type?.name === 'LeadBlock')[0]
  assert.deepEqual(JSON.parse(JSON.stringify(chefBlock.props.pros.map(bot => bot.id))), ['painter'])
  assert.equal(chefBlock.props.pros.length, 1)
  const tiers = walk(closed, node => node.type?.name === 'TierLabel')
  assert.equal(tiers.find(node => node.props.children[0] === 'Anbot direct' || textOf(node.props.children) === 'Anbot direct').props.count, 1)
  assert.equal(tiers.find(node => textOf(node.props.children) === 'Archived').props.count, 1)
  assert.equal(walk(closed, node => node.props?.bot?.id === 'ghost' && node.type?.name === 'BotRow').length, 0)
  assert.equal(walk(closed, node => node.props?.bot?.id === 'whisper' && node.type?.name === 'BotRow').length, 0)
  assert.equal(walk(closed, node => node.props?.bot?.id === 'vault' && node.type?.name === 'BotRow').length, 0)
  // The open hidden Bot is the exception; it appears in its own tier.
  const open = render({ roster, active: 'ghost' }).tree
  const openChef = walk(open, node => node.type?.name === 'LeadBlock')[0]
  assert.deepEqual(JSON.parse(JSON.stringify(openChef.props.pros.map(bot => bot.id))), ['painter', 'ghost'])
  assert.equal(openChef.props.pros.length, 2)
  const openVault = render({ roster, active: 'vault' }).tree
  assert.equal(walk(openVault, node => node.props?.bot?.id === 'vault' && node.type?.name === 'BotRow').length, 1)
  const openTiers = walk(openVault, node => node.type?.name === 'TierLabel')
  assert.equal(openTiers.find(node => textOf(node.props.children) === 'Archived').props.count, 2)
})

test('pinned rows come first inside each tier and keep the structural order otherwise', () => {
  const anbot = { id: 'anbot', name: 'Anbot', createdAt: 1 }
  const chef = { id: 'chef', name: 'Chef', createdAt: 2 }
  const astro = { id: 'astro', name: 'Astro', createdAt: 3, pinned: true }
  const writer = { id: 'writer', name: 'Writer', createdAt: 4 }
  const old = { id: 'old', name: 'Old', createdAt: 5, pinned: true }
  const gone = { id: 'gone', name: 'Gone', createdAt: 6, archived: true }
  const kept = { id: 'kept', name: 'Kept', createdAt: 7, archived: true, pinned: true }
  const room = { id: 'room', name: 'Room', createdAt: 8 }
  const roomPinned = { id: 'room-pinned', name: 'Pinned room', createdAt: 9, pinned: true }
  const agent = { id: 'agent', name: 'Agent', sessions: [], createdAt: 10 }
  const agentPinned = { id: 'agent-pinned', name: 'Pinned agent', sessions: [], createdAt: 11, pinned: true }
  const painter = { id: 'painter', name: 'Painter', createdAt: 12, managers: ['chef'] }
  const steno = { id: 'steno', name: 'Steno', createdAt: 13, managers: ['chef'], pinned: true }
  const bots = [anbot, chef, astro, writer, old, gone, kept, painter, steno]
  const roster = {
    mainBotId: 'anbot', mainBotIds: ['anbot', 'chef', 'astro'], bots,
    rooms: [room, roomPinned], agents: [agent, agentPinned],
    byId: Object.fromEntries(bots.map(bot => [bot.id, bot]), { ghost: { id: 'ghost' } }),
    roomsById: { room, 'room-pinned': roomPinned }, agentsById: { agent, 'agent-pinned': agentPinned },
    exchangeTurns: {}, ready: true, revision: 3,
  }
  const { tree } = render({ roster })
  const leads = walk(tree, node => node.type?.name === 'LeadBlock').map(node => node.props.lead.id)
  assert.deepEqual(JSON.parse(JSON.stringify(leads)), ['astro', 'chef'])
  const direct = walk(tree, node => node.type?.name === 'BotRow' && node.props.compact === true && !node.props.bot.archived).map(node => node.props.bot.id)
  assert.deepEqual(JSON.parse(JSON.stringify(direct)), ['old', 'writer'])
  const archived = walk(tree, node => node.type?.name === 'BotRow' && node.props.bot.archived === true).map(node => node.props.bot.id)
  assert.deepEqual(JSON.parse(JSON.stringify(archived)), ['kept', 'gone'])
  const rooms = walk(tree, node => node.type?.name === 'RoomRow').map(node => node.props.room.id)
  assert.deepEqual(JSON.parse(JSON.stringify(rooms)), ['room-pinned', 'room'])
  const agents = walk(tree, node => node.type?.name === 'AgentRow').map(node => node.props.agent.id)
  assert.deepEqual(JSON.parse(JSON.stringify(agents)), ['agent-pinned', 'agent'])
  // The lead's own professional Bots follow the same pin order inside the fold.
  const chefBlock = walk(tree, node => node.type?.name === 'LeadBlock' && node.props.lead.id === 'chef')[0]
  const fold = walk(LeadBlock(chefBlock.props), node => node.type?.name === 'BotRow' && node.props.compact === true)
  assert.deepEqual(JSON.parse(JSON.stringify(fold.map(node => node.props.bot.id))), ['steno', 'painter'])
})

test('the rail keeps the collapse switch, the card, icon entries and the rows', () => {
  const { tree } = render({ pref: 'rail' })
  const railTop = walk(tree, node => classes(node).includes('bt-rail-top'))[0]
  assert.ok(railTop)
  assert.equal(walk(railTop, node => node.type?.name === 'BotRow').length, 1)
  const entries = entriesOf(railTop)
  assert.equal(entries.length, SIDE_ENTRIES.length)
  assert.deepEqual(JSON.parse(JSON.stringify(entries.map(node => node.props.rail))), [true, true, true])
  assert.ok(walk(railTop, node => classes(node).includes('bt-rail-sep'))[0])
  assert.equal(walk(tree, node => classes(node).includes('bt-tier-label')).length, 0)
  assert.equal(walk(tree, node => node.type?.name === 'LeadBlock').length, 0)
  assert.ok(walk(tree, node => node.type?.name === 'RoomRow').length >= 1)
  assert.ok(walk(tree, node => node.type?.name === 'AgentRow').length >= 1)
})

test('the foot carries the account seat, the phone, the settings gear and the update cloud', () => {
  const { tree } = render({ panel: 'phone', update: { available: true, latest: '9.9.9', current: '0.0.1' } })
  const foot = walk(tree, node => classes(node).includes('bt-leftcol-foot'))[0]
  assert.ok(foot)
  assert.ok(walk(foot, node => node.type?.name === 'AccountSeat')[0])
  const updateButton = walk(foot, node => node.type?.name === 'UpdateButton')[0]
  assert.ok(updateButton)
  assert.ok(walk(updateButton.type(updateButton.props), node => classes(node).includes('bt-update'))[0])
  const phone = walk(foot, node => node.type === 'button' && node.props['aria-label'] === 'Mobile remote')[0]
  assert.ok(phone)
  assert.equal(phone.props['aria-current'], 'page')
  const gear = walk(foot, node => node.type === 'button' && node.props['aria-label'] === 'Settings')[0]
  assert.ok(gear)
  gear.props.onClick()
  assert.deepEqual(calls.filter(([kind]) => kind === 'settings'), [['settings', 'overview']])
})

test('typing in the column opens the palette with the first key', () => {
  calls.length = 0
  const { tree } = render()
  const content = walk(tree, node => classes(node).includes('bt-side'))[0]
  let prevented = false
  content.props.onKeyDown({
    defaultPrevented: false, key: 'a', metaKey: false, ctrlKey: false, altKey: false,
    nativeEvent: { isComposing: false }, target: { closest: () => null },
    preventDefault: () => { prevented = true },
  })
  assert.equal(prevented, true)
  assert.deepEqual(calls, [['palette', 'a']])
})
