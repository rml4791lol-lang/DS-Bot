import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isDshUiLang, parseDshUi } from './dsh-ui.ts'

// The shapes a Bot actually writes: a document, a single component, and the
// leftovers that must not crash the chat.
const CARD = [
  '```dsh-ui',
  JSON.stringify({
    title: '模型额度 · 02:00 自动刷新的真实余量',
    gap: 12,
    items: [
      { type: 'callout', tone: 'info', content: '**DeepSeek** 余额 `¥ 41.20`，够用。' },
      { type: 'table', columns: [{ key: 'model', label: '模型' }, { key: 'left', label: '剩余' }], rows: [['v4.1', '38%'], ['v4.0', '71%']] },
      { type: 'badge', tone: 'success', label: '刷新正常' },
      { type: 'progress', label: '上下文', percent: 62, valueLabel: '62%' },
      { type: 'list', items: ['第一步', '第二步'] },
      { type: 'text', content: '下一轮 02:00 自动刷新。' },
    ],
  }),
  '```',
].join('\n')

test('a dsh-ui fence parses into a document', () => {
  const doc = parseDshUi(CARD.replace(/^```dsh-ui\n|\n```$/g, ''))
  assert.ok(doc)
  assert.equal(doc.title, '模型额度 · 02:00 自动刷新的真实余量')
  assert.equal(doc.gap, 12)
  assert.deepEqual(doc.items.map(item => item.type), ['callout', 'table', 'badge', 'progress', 'list', 'text'])
})

test('the language is the first word of the fence language', () => {
  assert.equal(isDshUiLang('dsh-ui'), true)
  assert.equal(isDshUiLang('DSH-UI'), true)
  assert.equal(isDshUiLang('dsh-ui extra'), true)
  assert.equal(isDshUiLang('ts'), false)
  assert.equal(isDshUiLang(undefined), false)
})

test('invalid JSON is not a card and keeps the fence as text', () => {
  assert.equal(parseDshUi('{"items": [}'), undefined)
  assert.equal(isDshUiLang('dsh-ui'), true)
})

test('a component without items is a one-item card', () => {
  const doc = parseDshUi(JSON.stringify({ type: 'callout', tone: 'warning', content: '注意' }))
  assert.ok(doc)
  assert.deepEqual(doc.items, [{ type: 'callout', tone: 'warning', content: '注意' }])
  assert.equal(doc.gap, 12)
})

test('unknown components degrade to a placeholder instead of failing', () => {
  const doc = parseDshUi(JSON.stringify({ items: [{ type: 'chart', data: [] }, { type: 'text', content: 'ok' }] }))
  assert.ok(doc)
  assert.deepEqual(doc.items[0], { type: 'unsupported', kind: 'chart' })
  assert.equal(doc.items.length, 2)
})

test('tones map to the four card tones', () => {
  const doc = parseDshUi(JSON.stringify({ items: [
    { type: 'badge', tone: 'good', label: 'a' },
    { type: 'badge', tone: 'warn', label: 'b' },
    { type: 'badge', tone: 'bad', label: 'c' },
    { type: 'badge', tone: 'info', label: 'd' },
  ] }))
  assert.ok(doc)
  assert.deepEqual(doc.items.map(item => item.type === 'badge' ? item.tone : undefined), ['success', 'warning', 'error', 'info'])
})

test('progress is clamped and label falls back to the percentage', () => {
  const doc = parseDshUi(JSON.stringify({ items: [
    { type: 'progress', value: 140 },
    { type: 'progress', percent: -5, label: '低' },
  ] }))
  assert.ok(doc)
  const [high, low] = doc.items
  assert.equal(high.type === 'progress' ? high.value : NaN, 100)
  assert.equal(low.type === 'progress' ? low.value : NaN, 0)
  assert.equal(low.type === 'progress' ? low.label : '', '低')
})

test('table columns accept strings and cells accept numbers', () => {
  const doc = parseDshUi(JSON.stringify({ items: [{ type: 'table', columns: ['A', 'B'], rows: [[1, 'x']] }] }))
  assert.ok(doc)
  assert.deepEqual(doc.items[0], { type: 'table', columns: [{ key: 'A', label: 'A' }, { key: 'B', label: 'B' }], rows: [['1', 'x']] })
})

test('an empty or unusable document is not drawn', () => {
  assert.equal(parseDshUi('{}'), undefined)
  assert.equal(parseDshUi('{"items":[]}'), undefined)
  assert.equal(parseDshUi('{"items":[{"type":"table","columns":[]}]}'), undefined)
})

test('gap is clamped to a readable card spacing', () => {
  const doc = parseDshUi(JSON.stringify({ gap: 999, items: [{ type: 'text', content: 'x' }] }))
  assert.ok(doc)
  assert.equal(doc.gap, 48)
})
