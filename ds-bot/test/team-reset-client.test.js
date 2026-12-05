import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))

async function loadBundle(contents) {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: repoRoot },
    bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
    external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
  })
  return outputFiles[0].text
}

// A React stand-in with real hook slots per component path and no effects. A click handler
// is called through the found node, then the tree is drawn again with the same state.
function makeHarness() {
  const states = new Map()
  let path = ''
  let hook = 0
  const slot = () => `${path}#${hook++}`
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false && child !== true) }),
    useState(initial) {
      const key = slot()
      if (!states.has(key)) states.set(key, typeof initial === 'function' ? initial() : initial)
      return [states.get(key), (next) => { states.set(key, typeof next === 'function' ? next(states.get(key)) : next) }]
    },
    useRef(initial) {
      const key = slot()
      if (!states.has(key)) states.set(key, { current: initial })
      return states.get(key)
    },
    useMemo(make) { slot(); return make() },
    useCallback(fn) { slot(); return fn },
    useId() { return 'bt-id' },
    createContext(value) { return { Provider: ({ children }) => children, value } },
    useContext(context) { return context?.value },
    useEffect() {},
    useLayoutEffect() {},
  }
  const expand = (node, at = 'root') => {
    if (Array.isArray(node)) return node.map((child, index) => expand(child, `${at}[${index}]`))
    if (!node || typeof node !== 'object') return node
    if (node.type === React.Fragment) return expand(node.children, `${at}.F`)
    if (typeof node.type === 'function') {
      path = `${at}/${node.type.name || 'Fn'}`
      hook = 0
      return expand(node.type({ ...node.props, children: node.children }), path)
    }
    return { ...node, children: expand(node.children, `${at}.${String(node.type)}`) }
  }
  return { React, render: element => expand(element) }
}

function findAll(node, match, out = []) {
  if (Array.isArray(node)) { for (const child of node) findAll(child, match, out); return out }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  for (const child of node.children ?? []) findAll(child, match, out)
  return out
}
const textOf = node => (Array.isArray(node) ? node.map(textOf).join('')
  : typeof node === 'string' || typeof node === 'number' ? String(node)
  : node && typeof node === 'object' ? (node.children ?? []).map(textOf).join('') : '')
const button = (tree, wanted) => findAll(tree, node => node.type === 'button' && textOf(node).trim() === wanted)[0]

// The settings dialog's own card and row components, reduced to their boxes.
const Section = ({ className = '', children }) => ({ type: 'div', props: { className: `bt-set-section ${className}`.trim() }, children: [{ type: 'div', props: { className: 'bt-set-card' }, children }] })

const DATA = '/tmp/fresh-team/home/bot'

test('the team page entry shows a confirmation card and Cancel makes no request', async () => {
  const code = await loadBundle("export { TeamReset } from './src/client/team-reset.js'")
  const calls = []
  const { React, render } = makeHarness()
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, id => (id === 'react' ? React : {}))
  const { TeamReset } = module.exports
  const actions = { resetTeam: () => { calls.push('reset'); return Promise.resolve({}) } }
  const tree = () => render(React.createElement(TeamReset, { roster: { dataPath: DATA }, actions, Section }))

  let page = tree()
  const open = button(page, 'Restart (backup first)')
  assert.ok(open, 'the Team page has the reset entry')
  assert.equal(findAll(page, node => node.props?.className === 'bt-set-card').length, 0)

  open.props.onClick()
  page = tree()
  const card = findAll(page, node => node.props?.className === 'bt-set-card')
  assert.equal(card.length, 1, 'the confirmation card appears')
  const cardText = textOf(card[0])
  assert.match(cardText, new RegExp(`Back up to.*${DATA}-backup-`), 'the card names the backup path')
  assert.match(cardText, /Deletes every Bot, group chat, goal and work ticket, and their sessions\. Leaves one fresh Anbot\./)

  button(page, 'Cancel').props.onClick()
  page = tree()
  assert.equal(findAll(page, node => node.props?.className === 'bt-set-card').length, 0)
  assert.deepEqual(calls, [], 'Cancel does not call the host')
})

test('confirm calls team-reset once and the card then shows the backup path and counts', async () => {
  const code = await loadBundle("export { TeamReset } from './src/client/team-reset.js'")
  const calls = []
  let finish
  const { React, render } = makeHarness()
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, id => (id === 'react' ? React : {}))
  const { TeamReset } = module.exports
  const actions = { resetTeam: () => { calls.push('reset'); return new Promise((done) => { finish = done }) } }
  const tree = () => render(React.createElement(TeamReset, { roster: { dataPath: DATA }, actions, Section }))

  button(tree(), 'Restart (backup first)').props.onClick()
  let page = tree()
  button(page, 'Restart').props.onClick()
  page = tree()
  assert.equal(calls.length, 1, 'Confirm calls team-reset')
  assert.equal(textOf(page).includes('Restarting…'), true, 'the button says it is working')

  finish({ at: 1, backup: `${DATA}-backup-2026-12-05T20-00-00-000Z`, files: 12, bytes: 2048, deleted: { bots: 2, groups: 1, goals: 1, works: 1 } })
  await new Promise(resolve => setImmediate(resolve))
  page = tree()
  const card = findAll(page, node => node.props?.className === 'bt-set-card')[0]
  assert.ok(card, 'the result stays in the card')
  const cardText = textOf(card)
  assert.match(cardText, /Backed up to.*bot-backup-2026-12-05T20-00-00-000Z/)
  assert.match(cardText, /12 files · 2 KB/)
  assert.match(cardText, /Deleted 2 Bots, 1 group chats, 1 goals, 1 work tickets\./)
  assert.ok(button(page, 'Close'))
  assert.equal(calls.length, 1, 'one reset for one confirmation')
})

test('a refused reset stays in the card with the host message', async () => {
  const code = await loadBundle("export { TeamReset } from './src/client/team-reset.js'")
  const { React, render } = makeHarness()
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, id => (id === 'react' ? React : {}))
  const { TeamReset } = module.exports
  const failure = new Error('The backup does not match the data folder. Nothing was deleted.')
  const actions = { resetTeam: () => Promise.reject(failure) }
  const tree = () => render(React.createElement(TeamReset, { roster: { dataPath: DATA }, actions, Section }))

  button(tree(), 'Restart (backup first)').props.onClick()
  button(tree(), 'Restart').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  const page = tree()
  assert.equal(findAll(page, node => node.props?.className === 'bt-error bt-reset-error').length, 1)
  assert.match(textOf(page), /Nothing was deleted\./)
  assert.ok(button(page, 'Cancel'))
})

test('a result handed back after Settings closed opens once, then the entry asks again', async () => {
  const code = await loadBundle("export { TeamReset, noteResetResult } from './src/client/team-reset.js'")
  const { React, render } = makeHarness()
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, id => (id === 'react' ? React : {}))
  const { TeamReset, noteResetResult } = module.exports
  const result = { at: 1, backup: `${DATA}-backup-2026-12-05T20-00-00-000Z`, files: 9, bytes: 1024, deleted: { bots: 2, groups: 1, goals: 0, works: 0 } }
  noteResetResult(result)
  const actions = { resetTeam: () => Promise.resolve(result) }
  const tree = () => render(React.createElement(TeamReset, { roster: { dataPath: DATA }, actions, Section }))

  let page = tree()
  const card = findAll(page, node => node.props?.className === 'bt-set-card')[0]
  assert.ok(card, 'the reopened Team page shows the result card')
  assert.match(textOf(card), /bot-backup-2026-12-05T20-00-00-000Z/)
  button(page, 'Close').props.onClick()
  page = tree()
  assert.equal(findAll(page, node => node.props?.className === 'bt-set-card').length, 0)
  button(page, 'Restart (backup first)').props.onClick()
  page = tree()
  assert.match(textOf(findAll(page, node => node.props?.className === 'bt-set-card')[0]), /Back up to/)
})
