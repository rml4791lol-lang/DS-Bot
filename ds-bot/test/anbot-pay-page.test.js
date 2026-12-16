import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/client/anbot-pay-page.js', import.meta.url))],
  bundle: true, format: 'cjs', platform: 'browser', write: false, external: ['react'],
})

const settle = () => new Promise(resolve => setImmediate(resolve))
const textOf = node => Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'object' && node !== null ? textOf(node.props?.children) : node == null ? '' : String(node)
const buttons = node => Array.isArray(node) ? node.flatMap(buttons) : node && typeof node === 'object' ? [...(node.type === 'button' ? [node] : []), ...buttons(node.props?.children)] : []

const PLAN = { id: 1, title: 'Monthly', subtitle: 'One month', price: 39.9, currency: 'CNY', duration: { unit: 'month', value: 1 }, quotaTotal: 100, quotaReset: 'monthly', methods: ['wxpay'] }
const ME = { connected: true, proxyBase: 'https://pay.an520.fun', user: { id: 7, username: 'alice', displayName: 'Alice', balance: 12.5, currency: 'CNY' }, subscription: { active: [] } }

function bench({ status = ME, plans = [PLAN], order, orderStatus } = {}) {
  const cells = [], effects = [], timers = new Map()
  let cursor = 0
  const react = {
    createElement: (type, props, ...children) => typeof type === 'function'
      ? type({ ...props, children })
      : { type, props: { ...props, children } },
    useState(initial) {
      const index = cursor++
      if (!(index in cells)) cells[index] = initial
      return [cells[index], value => { cells[index] = typeof value === 'function' ? value(cells[index]) : value }]
    },
    useRef(initial) { const index = cursor++; return cells[index] ??= { current: initial } },
    useEffect(effect) { const index = cursor++; if (!(index in cells)) { cells[index] = true; effects.push(effect()) } },
  }
  const module = { exports: {} }
  runInNewContext(outputFiles[0].text, {
    module, exports: module.exports, require: () => react,
    setTimeout(fn, delay) { const id = Symbol(); timers.set(id, { fn, delay }); return id },
    clearTimeout: id => timers.delete(id),
  })
  const actions = {
    anbotStatus: async () => status,
    anbotPlans: async () => ({ plans }),
    anbotOrder: async () => order,
    anbotOrderStatus: async () => orderStatus,
    anbotOrderCancel: async () => ({}),
    anbotSignIn: async () => ({}),
    anbotSignOut: async () => ({}),
    setAnbotConfig: async () => ({}),
    anbotConnectProvider: async () => ({}),
  }
  const Section = { type: 'Section' }
  const Row = { type: 'Row' }
  const render = () => { cursor = 0; return module.exports.AnbotPayPage({ actions, Section, Row }) }
  // Skip the five-minute give-up timer: only the short poll schedule runs in the test.
  const flushTimers = async () => { for (const { fn, delay } of timers.values()) { timers.clear(); if (delay < 300_000) await fn() } }
  return { render, timers, flushTimers, cleanup: () => effects.forEach(cleanup => cleanup?.()) }
}

test('the developer hide-commercial switch removes prices, plans and payment from the user view', async () => {
  const hidden = {
    ...ME,
    hideCommercial: true,
    subscription: { active: [{ id: 1, planId: 1, amountTotal: 100, amountUsed: 25, status: 'active' }] },
  }
  const b = bench({ status: hidden })
  b.render()
  await settle()
  const tree = b.render()
  const copy = textOf(tree)
  assert.match(copy, /Commercial information hidden/)
  assert.doesNotMatch(copy, /39\.9|¥39\.90|Monthly/)
  assert.equal(buttons(tree).some(node => textOf(node) === 'Choose'), false)
  assert.equal(buttons(tree).some(node => textOf(node) === 'Pay ¥39.90'), false)
  b.cleanup()
})

test('paid_pending_grant shows the landing notice, keeps polling slowly, and disables cancel', async () => {
  const order = { orderId: 'ORD-1', status: 'pending', amount: 39.9, currency: 'CNY', expiresAt: '2026-11-27T08:00:00Z', mode: 'qr', qr: { image: 'data:image/png;base64,xx' } }
  const b = bench({ order, orderStatus: { orderId: 'ORD-1', status: 'paid_pending_grant' } })
  b.render()
  await settle()

  const pick = buttons(b.render()).find(node => textOf(node) === 'Choose')
  pick.props.onClick()
  const confirm = buttons(b.render()).find(node => textOf(node).startsWith('Pay '))
  assert.ok(confirm, 'the confirm step shows before an order is placed')
  confirm.props.onClick()
  await settle()

  await b.flushTimers()
  await settle()

  const tree = b.render()
  assert.match(textOf(tree), /Paid, waiting for the subscription to land\./)
  const cancel = buttons(tree).find(node => textOf(node) === 'Cancel payment')
  assert.ok(cancel, 'the cancel button renders')
  assert.equal(cancel.props.disabled, true)
  b.cleanup()
})
