import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// WorkStatus renders plain element objects, so a React stand-in is enough: the
// test reads the tree it returns rather than a DOM.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const react = {
  createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.length > 1 ? children : children[0] } }),
  Fragment: Symbol('Fragment'),
  useEffect() {}, useLayoutEffect() {}, useState: initial => [initial, () => {}],
  useMemo: make => make(), useRef: current => ({ current }), useId: () => 'id',
}

const stubs = {
  name: 'work-status-stubs',
  setup(build) {
    const paths = {
      '@firexcore/agent-orbs': 'export const AgentOrb = () => null',
      './cells.js': 'export const Elapsed = () => "1s"\nexport const Shimmer = ({ children }) => children',
      './icons.js': 'export const ChevronDownIcon = () => null',
      './i18n.js': 'export const t = (key, vars) => vars ? key.replace(/\\{(\\w+)\\}/g, (_, name) => vars[name]) : key',
    }
    build.onResolve({ filter: /^(@firexcore\/agent-orbs|\.\/(cells|icons|i18n)\.js)$/ }, args => ({ path: args.path, namespace: 'stub' }))
    build.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: paths[args.path], loader: 'js' }))
  },
}

const { outputFiles } = await build({
  stdin: { contents: "export { WorkStatus } from './src/client/work-status.js'", resolveDir: PLUGIN },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react'], plugins: [stubs],
})
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports,
  require: id => (id === 'react' ? react : {}),
})
const { WorkStatus } = module.exports

const ops = Array.from({ length: 9 }, (_, index) => ({ id: `tool-${index}`, text: 'Read', target: `file-${index}.png` }))
const props = {
  phrase: { key: 'p1', text: 'Working' }, startAt: Date.now(), toolCount: 9, firstToolAt: Date.now(),
  stats: { speed: 203, tokens: 81_500_000 }, metrics: { speed: true, tokens: true }, ops, onToggle() {},
}

test('the status is one disclosure button with a chevron', () => {
  const tree = WorkStatus({ ...props, open: false })
  const head = tree.props.children[0]
  assert.equal(head.type, 'button')
  assert.equal(head.props['aria-expanded'], false)
  assert.equal(head.props['aria-label'], 'Show steps')
  assert.equal(head.props.disabled, false)
  assert.equal(head.props.children.at(-1).props.className, 'bt-work-chevron')
  assert.equal(tree.props.children.length, 2)
})

test('opening lists every step in one labelled, focusable panel', () => {
  const tree = WorkStatus({ ...props, open: true })
  const head = tree.props.children[0]
  assert.equal(head.props['aria-expanded'], true)
  assert.equal(head.props['aria-label'], 'Hide steps')
  const panel = tree.props.children[1]
  assert.equal(panel.props.className, 'bt-work-panel')
  assert.equal(panel.props.role, 'region')
  assert.equal(panel.props.tabIndex, 0)
  assert.equal(panel.props.children.length, 9)
  assert.equal(panel.props.children[0].props.children[0].props.children, 'Read')
  assert.equal(panel.props.children[0].props.children[1].props.children, 'file-0.png')
})

test('a turn without operations has nothing to open', () => {
  const tree = WorkStatus({ ...props, ops: [], open: false })
  const head = tree.props.children[0]
  assert.equal(head.props.disabled, true)
  assert.equal(head.props['aria-expanded'], undefined)
  assert.equal(tree.props.children.length, 2)
})
