import test from 'node:test'
import assert from 'node:assert/strict'
import { gradeOf, nextGrade, stepGrade, wilson } from '../src/client/dex-model.js'

// Replays a run of units and returns the final grade plus every change as "n:from>to",
// the format ds-bot/dev/grade-sim.py prints.
function replay(start, units) {
  let grade = start
  let completionPassed = 0
  let fitPassed = 0
  const changes = []
  units.forEach(([completion, fit], index) => {
    completionPassed += completion
    fitPassed += fit
    const n = index + 1
    const next = stepGrade(grade, completionPassed, n, fitPassed, n, start)
    if (next !== grade) { changes.push(`${n}:${grade}>${next}`); grade = next }
  })
  return { final: grade, changes }
}

const clean = count => Array.from({ length: count }, () => [1, 1])
const failed = count => Array.from({ length: count }, () => [0, 1])
const dirty = count => Array.from({ length: count }, () => [1, 0])
const bad = count => Array.from({ length: count }, () => [0, 0])
// Exactly numerator/denominator of the units pass, spread evenly; a failed unit is not fit-clean either.
const spread = (numerator, denominator, count) => Array.from({ length: count }, (_, k) => ((k * numerator) % denominator < numerator ? [1, 1] : [0, 0]))
const every = (period, unit, count) => Array.from({ length: count }, (_, k) => ((k + 1) % period === 0 ? unit : [1, 1]))

function same(start, units, final, changes, label) {
  const run = replay(start, units)
  assert.equal(run.final, final, `${label}: final grade`)
  assert.deepEqual(run.changes, changes, `${label}: changes`)
}

test('wilson bounds match the reference values and handle zero samples', () => {
  // Reference values from the same formula in ds-bot/dev/grade-sim.py (z = 1.645).
  assert.deepEqual(wilson(0, 0), { lower: 0, upper: 1 })
  assert.ok(Math.abs(wilson(12, 12).lower - 0.8159920848767768) < 1e-12)
  assert.equal(wilson(12, 12).upper, 1)
  assert.ok(Math.abs(wilson(3, 6).lower - 0.2212428910844676) < 1e-12)
  assert.ok(Math.abs(wilson(3, 6).upper - 0.7787571089155324) < 1e-12)
  assert.ok(Math.abs(wilson(40, 50).lower - 0.6926630367198061) < 1e-12)
  assert.ok(Math.abs(wilson(40, 50).upper - 0.8765318513409044) < 1e-12)
})

test('the scenarios of ds-bot/dev/grade-sim.py replay with the same grades', () => {
  same('F', clean(80), 'A', ['3:F>E', '5:E>D', '8:D>C', '12:C>B', '30:B>A'], 'F start, every unit clean')
  same('B', clean(80), 'A', ['30:B>A'], 'B start, every unit clean')
  same('B', failed(60), 'E', ['11:B>C', '15:C>D', '22:D>E'], 'B start, every unit fails')
  same('B', dirty(60), 'E', ['11:B>C', '15:C>D', '22:D>E'], 'B start, fit never clean')
  same('A', bad(40), 'E', ['12:A>B', '13:B>C', '21:C>D', '31:D>E'], 'A start, everything fails')
  same('F', spread(1, 2, 400), 'F', [], 'F start, 50%')
  same('F', spread(7, 10, 400), 'D', ['17:F>E', '61:E>D'], 'F start, 70%')
  same('F', spread(17, 20, 400), 'B', ['7:F>E', '12:E>D', '27:D>C', '174:C>B'], 'F start, 85%')
  same('F', spread(9, 10, 400), 'B', ['7:F>E', '9:E>D', '18:D>C', '48:C>B'], 'F start, 90%')
  same('F', spread(19, 20, 400), 'A', ['7:F>E', '9:E>D', '13:D>C', '20:C>B', '100:B>A'], 'F start, 95%')
  same('F', [...clean(40), ...failed(25)], 'B', ['3:F>E', '5:E>D', '8:D>C', '12:C>B', '30:B>A', '54:A>B'], 'F start, 40 clean then failures')
  same('B', [...clean(20), ...bad(20)], 'C', ['34:B>C'], 'B start, 20 clean then everything fails')
  same('B', Array.from({ length: 120 }, (_, k) => (k % 2 ? failed(1)[0] : clean(1)[0])), 'C', ['48:B>C'], 'B start, alternating')
  same('F', every(6, failed(1)[0], 240), 'B', ['3:F>E', '5:E>D', '10:D>C', '29:C>B'], 'F start, one failure in six')
  same('F', [...clean(60), ...dirty(40)], 'C', ['3:F>E', '5:E>D', '8:D>C', '12:C>B', '30:B>A', '83:A>B', '97:B>C'], 'F start, clean then fit dirty')
  same('B', [...dirty(30), ...clean(60)], 'D', ['11:B>C', '15:C>D', '22:D>E', '75:E>D'], 'B start, fit dirty then clean')
})

test('the grade does not move when the evidence does not ask for it', () => {
  assert.equal(stepGrade('B', 0, 0, 0, 0, 'B'), 'B', 'a start grade stays with no evidence')
  assert.equal(stepGrade('F', 0, 0, 0, 0, 'F'), 'F', 'zero samples are F')
  assert.equal(stepGrade('B', 8, 8, 8, 8, 'B'), 'B', 'a lower bound below the start is not a reason to drop')
  assert.equal(stepGrade('B', 12, 12, 12, 12, 'B'), 'B', 'twelve clean units prove B, not more')
  assert.equal(stepGrade('B', 30, 30, 30, 30, 'B'), 'A', 'thirty clean units lift it past the start')
  assert.equal(stepGrade('B', 40, 50, 40, 50, 'B'), 'B', 'a mixed record does not drop on the first look')
})

test('a lower start grade is not lifted by pseudo-counts', () => {
  assert.equal(stepGrade('B', 0, 0, 0, 0, 'A'), 'B', 'the start only damps downgrades')
})

test('nextGrade names what is missing for the next grade', () => {
  assert.deepEqual(nextGrade('F', [{ key: 'completion', lower: 0.44, samples: 2 }, { key: 'fit', lower: 0.65, samples: 2 }]),
    { letter: 'E', need: [{ kind: 'samples', dim: 'completion', left: 1 }, { kind: 'samples', dim: 'fit', left: 1 }] })
  assert.deepEqual(nextGrade('E', [{ key: 'completion', lower: 0.52, samples: 6 }, { key: 'fit', lower: 0.52, samples: 6 }]),
    { letter: 'D', need: [{ kind: 'bound', dim: 'completion', lower: 0.52, line: 0.6 }, { kind: 'bound', dim: 'fit', lower: 0.52, line: 0.6 }] })
  assert.deepEqual(nextGrade('A', []), { letter: 'S', need: [{ kind: 'closed' }] })
})

test('gradeOf explains which dimension caps the result', () => {
  const capped = gradeOf(47, 47, 35, 47)
  assert.equal(capped.letter, 'C', 'completion at B is capped by fit')
  assert.equal(capped.cappedBy, 'fit')
  assert.equal(gradeOf(30, 30, 30, 30).cappedBy, null)
  assert.equal(gradeOf(30, 30, 30, 30).letter, 'A')
  assert.equal(gradeOf(0, 0, 0, 0).letter, 'F')
})
