import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEX_GRADES, DEX_IS_DEMO, dexAccept, dexDetail, dexEvidence, dexList } from '../src/client/dex-demo.js'

const CARD_KEYS = ['no', 'id', 'name', 'title', 'tier', 'origin', 'role', 'status', 'tags', 'avatar', 'grade', 'dims', 'evidence', 'windowDays', 'form', 'shiny', 'offers']

test('the demo source is labelled and hands the view the dex contract', () => {
  assert.equal(DEX_IS_DEMO, true)
  const cards = dexList()
  assert.ok(cards.length > 0)
  assert.deepEqual(cards.map(card => card.no), cards.map((_, index) => index + 1), 'cards are numbered from 1')
  for (const card of cards) {
    for (const key of CARD_KEYS) assert.ok(key in card, `${card.id} has ${key}`)
    assert.ok(DEX_GRADES.includes(card.grade.letter), `${card.id} has a grade letter`)
    assert.ok(card.grade.cappedBy === null || ['completion', 'fit'].includes(card.grade.cappedBy))
    assert.deepEqual(card.dims.map(dim => dim.key), ['completion', 'fit'])
    assert.ok(card.tags.every(tag => ['fixed', 'earned', 'remark'].includes(tag.kind)))
    assert.deepEqual(dexDetail(card.id).offers.map(offer => offer.id), card.offers, `${card.id} lists the offers its detail carries`)
  }
})

test('the filters narrow the list and the search reads name, title and tags', () => {
  const all = dexList()
  for (const letter of DEX_GRADES) assert.deepEqual(dexList({ grade: letter }).map(card => card.id), all.filter(card => card.grade.letter === letter).map(card => card.id))
  assert.ok(dexList({ shiny: true }).every(card => card.shiny))
  assert.ok(dexList({ evolvable: true }).every(card => card.offers.length > 0))
  const byRemark = dexList({ q: 'Owns short video' })
  assert.deepEqual(byRemark.map(card => card.id), ['chef'])
  assert.equal(dexList({ q: 'no such bot' }).length, 0)
})

test('every Bot without samples has no evidence, and the next-grade needs are keys', () => {
  for (const card of dexList()) {
    const rows = dexEvidence(card.id)
    assert.equal(rows.length === 0, card.evidence === 0, `${card.id} shows evidence only with samples`)
    assert.ok(rows.every(row => row.blind === true || row.source === 'handoff'))
    for (const need of dexDetail(card.id).next.need) {
      if (need.kind === 'samples') assert.ok(need.left > 0 && ['completion', 'fit'].includes(need.dim))
      else if (need.kind === 'bound') assert.ok(need.lower < need.line && ['completion', 'fit'].includes(need.dim))
      else assert.equal(need.kind, 'closed')
    }
  }
})

test('accepting a branch is the one write: the offer leaves and cannot be taken twice', () => {
  const before = dexDetail('engineer')
  assert.equal(before.offers.length, 1)
  const [branch] = before.offers[0].branches
  assert.equal(dexAccept('engineer', before.offers[0].id, branch.id).offers.length, 0)
  assert.deepEqual(dexList({ evolvable: true }).map(card => card.id), [])
  assert.throws(() => dexAccept('engineer', before.offers[0].id, branch.id), /unknown offer/)
})
