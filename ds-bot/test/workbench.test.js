import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

const { outputFiles } = await build({
  stdin: {
    contents: "export { WorkbenchView, WorkbenchPanel, ModulePanel, ModulePage, MODULE_PAGE_IDS, MODULE_TEXT } from './src/client/workbench.js'\nexport { SIDE_ENTRIES, sideEntries, panelForEntry } from './src/client/side-entries.js'\nexport { DICTIONARY } from './src/client/i18n.js'",
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const module = { exports: {} }
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useEffect() {}, useLayoutEffect() {}, useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] }, useMemo: make => make(), useRef: value => ({ current: value }),
}
const window = { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} }
const document = { body: {}, documentElement: { hasAttribute: () => false }, addEventListener() {}, removeEventListener() {}, querySelector: () => null }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, window, document,
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { WorkbenchView, ModulePage, MODULE_PAGE_IDS, MODULE_TEXT, SIDE_ENTRIES, sideEntries, panelForEntry, DICTIONARY } = module.exports

const walk = (node, match, out = []) => {
  if (Array.isArray(node)) { node.forEach(child => walk(child, match, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  walk(node.props?.children, match, out)
  return out
}
const classes = node => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
const textOf = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}

const modules = [
  { id: 'sites', plugin: 'builtin:sites', on: true, bots: [], line: { kind: 'sites', online: 2 } },
  { id: 'video', plugin: 'dsh:video-desk', on: false, bots: [], line: null },
  { id: 'home', plugin: null, on: false, bots: [], line: null },
]
const calls = []
const open = module => calls.push(['open', module.id])
const toggle = (module, on) => calls.push(['toggle', module.id, on])
// The wall holds card elements; render each card to reach its nodes, as the slot does.
const cards = wall => walk(wall, node => node.type?.name === 'ModuleCard').map(node => node.type(node.props))

test('the card wall counts on, off and unavailable modules and says so', () => {
  const tree = WorkbenchView({ modules, onOpen: open, onToggle: toggle })
  assert.equal(textOf(walk(tree, node => node.type === 'h1')[0]), 'Workbench')
  assert.equal(textOf(walk(tree, node => classes(node).includes('bt-page-sum'))[0]), '1 on · 1 can be turned on · 1 not available yet')
  const withoutRest = WorkbenchView({ modules: modules.slice(0, 2), onOpen: open, onToggle: toggle })
  assert.equal(textOf(walk(withoutRest, node => classes(node).includes('bt-page-sum'))[0]), '1 on · 1 can be turned on')
})

test('an open module card says what it is doing now and opens', () => {
  const wall = WorkbenchView({ modules, onOpen: open, onToggle: toggle })
  const site = cards(wall)[0]
  assert.equal(site.props['data-on'], '')
  assert.equal(textOf(walk(site, node => classes(node).includes('bt-wb-line'))[0]), '2 sites online')
  assert.equal(textOf(walk(site, node => node.type === 'h2')[0]), 'Sites')
  const opener = walk(site, node => classes(node).includes('bt-wb-open'))[0]
  assert.equal(opener.type, 'button')
  assert.equal(opener.props['aria-label'], 'Open Sites')
  opener.props.onClick()
  assert.deepEqual(calls.at(-1), ['open', 'sites'])
  const go = walk(site, node => classes(node).includes('bt-wb-go'))[0]
  assert.equal(textOf(go).trim(), 'Open')
  go.props.onClick()
  assert.deepEqual(calls.at(-1), ['open', 'sites'])
})

test('a module with a provider but off offers only turning it on', () => {
  const wall = WorkbenchView({ modules, onOpen: open, onToggle: toggle })
  const video = cards(wall)[1]
  assert.equal(video.props['data-on'], undefined)
  assert.equal(textOf(walk(video, node => classes(node).includes('bt-wb-line'))[0]), 'Not on yet')
  assert.equal(walk(video, node => classes(node).includes('bt-wb-open'))[0].type, 'div')
  assert.equal(walk(video, node => classes(node).includes('bt-wb-go')).length, 0)
  const turn = walk(video, node => classes(node).includes('bt-send'))[0]
  assert.equal(textOf(turn), 'Turn on')
  turn.props.onClick()
  assert.deepEqual(calls.at(-1), ['toggle', 'video', true])
})

test('a module with no tool has no action and no page', () => {
  const wall = WorkbenchView({ modules, onOpen: open, onToggle: toggle })
  const home = cards(wall)[2]
  assert.equal(textOf(walk(home, node => classes(node).includes('bt-wb-line'))[0]), 'No tool yet')
  assert.equal(walk(home, node => classes(node).includes('bt-wb-open'))[0].type, 'div')
  assert.equal(walk(home, node => classes(node).includes('bt-wb-go')).length, 0)
  assert.equal(walk(home, node => classes(node).includes('bt-send')).length, 0)
  assert.equal(textOf(walk(home, node => classes(node).includes('bt-wb-none'))[0]), 'No Bot yet')
  const unavailable = ['desk', 'files', 'notes', 'video', 'board', 'circle', 'home']
  assert.deepEqual(JSON.parse(JSON.stringify(MODULE_PAGE_IDS)), ['sites'])
  for (const id of MODULE_PAGE_IDS) assert.equal(unavailable.includes(id), false)
})

test('a module page is the crumb, its header, the tool and the two empty records', () => {
  const back = []
  const told = []
  const page = ModulePage({
    module: { ...modules[0], bots: [{ id: 'w1', name: 'Writer' }] },
    tool: { type: 'div', props: { className: 'bt-sites-body', children: [] } },
    onBack: () => back.push(true),
    onTell: id => told.push(id),
  })
  assert.equal(walk(page, node => classes(node).includes('bt-crumb'))[0].props['aria-label'], 'Where this page is')
  const crumb = walk(page, node => node.type === 'button' && textOf(node) === 'Workbench')[0]
  assert.ok(crumb)
  crumb.props.onClick()
  assert.deepEqual(back, [true])
  assert.equal(textOf(walk(page, node => node.type === 'h1')[0]), 'Sites')
  assert.equal(textOf(walk(page, node => classes(node).includes('bt-mod-what'))[0]), 'The sites you publish, and who reads them')
  assert.ok(walk(page, node => classes(node).includes('bt-mod-tool') && classes(node).includes('has-tool'))[0])
  assert.deepEqual(JSON.parse(JSON.stringify(walk(page, node => classes(node).includes('bt-mod-note')).map(textOf))), ['Nothing yet.', 'Nothing yet.'])
  const more = walk(page, node => classes(node).includes('bt-mod-more'))[0]
  assert.equal(textOf(more), 'Set one')
  more.props.onClick()
  assert.deepEqual(told, ['w1'])
})

test('a module page without Bots has no Set one, and without a tool says it is being built', () => {
  const page = ModulePage({ module: { ...modules[2], on: true, bots: [] }, onBack() {}, onTell() {} })
  assert.equal(walk(page, node => classes(node).includes('bt-mod-more')).length, 0)
  assert.equal(textOf(walk(page, node => textOf(node) === 'The tool')[0]), 'The tool')
  assert.equal(textOf(walk(page, node => classes(node).includes('bt-mod-lead'))[0]), 'The tool is still being built.')
  assert.equal(textOf(walk(page, node => classes(node).includes('bt-mod-whats'))[0]), 'It will have:')
  assert.deepEqual(JSON.parse(JSON.stringify(walk(page, node => node.type === 'li').map(textOf))), JSON.parse(JSON.stringify(MODULE_TEXT.home.parts)))
})

test('one site reads singular and a provider without a page has no open action', () => {
  const wall = WorkbenchView({
    modules: [
      { id: 'sites', plugin: 'builtin:sites', on: true, bots: [], line: { kind: 'sites', online: 1 } },
      { id: 'desk', plugin: 'builtin:desk', on: true, bots: [], line: null },
    ],
    onOpen: open,
    onToggle: toggle,
  })
  assert.equal(textOf(walk(cards(wall)[0], node => classes(node).includes('bt-wb-line'))[0]), '1 site online')
  const unregistered = cards(wall)[1]
  assert.equal(walk(unregistered, node => node.type === 'button' && node.props['aria-label'] === 'Open Publishing desk').length, 0)
  assert.equal(walk(unregistered, node => classes(node).includes('bt-wb-go')).length, 0)
})

test('an on module with no fact writes no line', () => {
  const wall = WorkbenchView({ modules: [{ id: 'sites', plugin: 'builtin:sites', on: true, bots: [], line: null }], onOpen: open, onToggle: toggle })
  const site = cards(wall)[0]
  assert.equal(walk(site, node => classes(node).includes('bt-wb-line')).length, 0)
})

test('every module name, description and tool list is in every string table', () => {
  const keys = new Set(Object.values(MODULE_TEXT).flatMap(text => [text.name, text.what, ...(text.parts ?? [])]))
  keys.add('{n} sites online')
  keys.add('1 site online')
  keys.add('It will have:')
  const missing = []
  for (const locale of ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de']) {
    for (const key of keys) if (!Object.hasOwn(DICTIONARY[locale] ?? {}, key)) missing.push(`${locale}: ${key}`)
  }
  assert.deepEqual(missing, [])
})

test('workbench is the first fixed entry, and a module page counts as workbench', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(SIDE_ENTRIES.map(entry => entry.id))), ['workbench', 'schedules', 'plugins'])
  assert.equal(textOf(SIDE_ENTRIES[0].label), 'Workbench')
  assert.equal(panelForEntry('module:sites'), 'workbench')
  const here = sideEntries('workbench', {})
  assert.deepEqual(JSON.parse(JSON.stringify(here.map(entry => entry.active))), [true, false, false])
  const inModule = sideEntries('module:sites', {})
  assert.deepEqual(JSON.parse(JSON.stringify(inModule.map(entry => entry.active))), [true, false, false])
  const inSchedules = sideEntries('schedules', {})
  assert.deepEqual(JSON.parse(JSON.stringify(inSchedules.map(entry => entry.active))), [false, true, false])
})

test('the workbench and module panels fetch, refresh on toggle, and unmount without an error', async () => {
  const React = createRequire(import.meta.url)('react')
  const ReactDOM = createRequire(import.meta.url)('react-dom')
  const { createRoot } = createRequire(import.meta.url)('react-dom/client')
  const { JSDOM } = createRequire(join(PLUGIN, 'dev/harness/package.json'))('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>')
  const globals = {
    window: dom.window, document: dom.window.document,
    Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: id => clearTimeout(id),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]))
  Object.assign(globalThis, globals)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const panelModule = { exports: {} }
  try {
    runInNewContext(outputFiles[0].text, {
      module: panelModule, exports: panelModule.exports, ...globals,
      require: name => (name === 'react' ? React : name === 'react-dom/client' ? { createRoot } : ReactDOM),
    })
    const { WorkbenchPanel: Panel, ModulePanel: Module } = panelModule.exports
    const roster = { ready: true }
    const useRoster = pick => pick(roster)

    // WorkbenchPanel: the list arrives, the toggle answers a new list, Open leaves the page.
    let modules = [
      { id: 'sites', plugin: 'builtin:sites', on: false, bots: [], line: null },
      { id: 'home', plugin: null, on: false, bots: [], line: null },
    ]
    const calls = []
    const actions = {
      modules: async () => modules,
      setModule: async (id, patch) => {
        modules = modules.map(module => (module.id === id ? { ...module, on: patch.on ?? module.on } : module))
        return modules
      },
      selectPanel: id => calls.push(['panel', id]),
      reportError: () => {},
    }
    const container = dom.window.document.createElement('div')
    dom.window.document.body.append(container)
    const root = createRoot(container)
    await React.act(async () => {
      root.render(React.createElement(Panel, { useRoster, actions }))
      await Promise.resolve()
    })
    const siteCard = () => [...container.querySelectorAll('.bt-wb-card')].find(card => card.querySelector('h2')?.textContent === 'Sites')
    assert.ok(siteCard())
    await React.act(async () => { siteCard().querySelector('.bt-send').click(); await Promise.resolve() })
    assert.ok(siteCard().querySelector('.bt-wb-go'))
    assert.equal(siteCard().hasAttribute('data-on'), true)
    await React.act(async () => { siteCard().querySelector('.bt-wb-go').click() })
    assert.deepEqual(calls, [['panel', 'module:sites']])
    await React.act(async () => root.unmount())
    assert.equal(container.children.length, 0)

    // ModulePanel: it asks for the tool's data, shows the page, and unmounts without
    // an error; a data answer arriving after unmount must stay harmless.
    let resolveSites
    let siteCalls = 0
    const sites = new Promise(resolve => { resolveSites = resolve })
    const moduleActions = {
      modules: async () => [{ id: 'sites', plugin: 'builtin:sites', on: true, bots: [], line: { kind: 'sites', online: 0 } }],
      sites: () => { siteCalls += 1; return sites },
      selectPanel: () => {}, openSession: () => {}, reportError: () => {},
    }
    const moduleContainer = dom.window.document.createElement('div')
    dom.window.document.body.append(moduleContainer)
    const moduleRoot = createRoot(moduleContainer)
    await React.act(async () => {
      moduleRoot.render(React.createElement(Module, { moduleId: 'sites', useRoster, actions: moduleActions }))
      await Promise.resolve()
    })
    assert.ok(moduleContainer.querySelector('.bt-mod'))
    assert.equal(siteCalls, 1)
    assert.deepEqual([...moduleContainer.querySelectorAll('.bt-mod-note')].map(node => node.textContent), ['Nothing yet.', 'Nothing yet.'])
    await React.act(async () => moduleRoot.unmount())
    resolveSites({ version: 1, groups: [], sites: [], counts: { total: 0, online: 0, local: 0, attention: 0, groups: 0, archived: 0 } })
    await React.act(async () => { await Promise.resolve() })
    assert.equal(moduleContainer.children.length, 0)
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
})
