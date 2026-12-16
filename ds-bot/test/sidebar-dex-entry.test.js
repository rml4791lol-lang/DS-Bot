import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

// The sidebar's row components run as plain functions over a minimal React stand-in,
// as in sidebar-switch.test.js.
const { outputFiles } = await build({
  stdin: { contents: "export { TeamSidebar } from './src/client/sidebar.js'", resolveDir: PLUGIN },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useEffect() {}, useLayoutEffect() {}, useState: initial => [initial, () => {}],
  useMemo: make => make(), useRef: current => ({ current }), useId: () => 'id',
}
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, window: { innerWidth: 1280 },
  require: name => (name === 'react' ? react : {}),
})
const { TeamSidebar } = module.exports

const walk = (node, match, out = []) => {
  if (Array.isArray(node)) { node.forEach(child => walk(child, match, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  walk(node.props?.children, match, out)
  return out
}
const classes = node => String(node?.props?.className ?? '').split(' ')
const isEntry = node => node?.type?.name === 'DexEntry'
const openPanel = activePanelId => pick => pick({ activePanelId })

// The team column with the dex's entry, drawn one level down into its button.
function column({ pref = 'open', usePanelInfo = openPanel(null) } = {}) {
  const opened = []
  const roster = { bots: [], rooms: [], agents: [], byId: {}, roomsById: {}, ready: true }
  const actions = Object.fromEntries(['openSession', 'openAgent', 'openAgentSession', 'newAgentSession', 'openMenu', 'toggleSidebar'].map(name => [name, () => {}]))
  actions.selectPanel = id => { opened.push(id) }
  const tree = TeamSidebar({
    actions, useSidebarPref: () => pref, usePanelInfo,
    useRoster: pick => pick(roster), useUi: pick => pick({ unread: {} }), useRegistry: pick => pick({}),
    useSessions: pick => pick({ ids: [], byId: {} }), useUpdate: () => ({}),
    useSessionStatus: pick => pick(new Map()),
  })
  const [entry] = walk(tree, isEntry)
  assert.ok(entry !== undefined, 'the column draws the dex entry')
  return { tree, button: entry.type(entry.props), opened }
}
// Whether the entry comes before the first child with the other class, inside the element with the class.
const entryBefore = (tree, className, otherClass) => {
  const kids = walk(tree, node => classes(node).includes(className))[0].props.children
  const entry = kids.findIndex(isEntry)
  return entry >= 0 && entry < kids.findIndex(kid => classes(kid).includes(otherClass))
}

test('the open column names the dex in a row above the Bot rows, and the row opens the dex page', () => {
  const { tree, button, opened } = column()
  assert.equal(button.props.type, 'button')
  assert.equal(button.props['aria-label'], undefined)
  assert.equal(button.props['aria-current'], undefined)
  assert.deepEqual(walk(button, node => classes(node).includes('bt-side-dex-label')).flatMap(node => node.props.children), ['Dex'])
  assert.ok(entryBefore(tree, 'bt-side', 'bt-list'), 'the row comes before the Bot rows')
  button.props.onClick()
  assert.deepEqual(opened, ['dex'])
})

test('the row marks the dex page while it is open', () => {
  assert.equal(column({ usePanelInfo: openPanel('dex') }).button.props['aria-current'], 'page')
  assert.equal(column({ usePanelInfo: openPanel('schedules') }).button.props['aria-current'], undefined)
  // A host that hands out no panel state still gets the row.
  assert.equal(column({ usePanelInfo: undefined }).button.props['aria-current'], undefined)
})

test('on the rail the entry is an icon button named for the dex, above the Bot rows', () => {
  const { tree, button, opened } = column({ pref: 'rail' })
  assert.ok(classes(button).includes('rail'))
  assert.equal(button.props['aria-label'], 'Dex')
  assert.equal(walk(button, node => classes(node).includes('bt-side-dex-label')).length, 0)
  assert.ok(entryBefore(tree, 'bt-rail-top', 'bt-rail-sep'), 'the entry sits above the rail separator')
  button.props.onClick()
  assert.deepEqual(opened, ['dex'])
})
