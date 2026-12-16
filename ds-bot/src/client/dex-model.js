// The grade rules of docs/plans/2026-12-03-evolution-and-grades.md, as pure functions.
// Nothing here touches storage: the grade is derived from counts, the same way
// ds-bot/dev/grade-sim.py replays it.

export const GRADES = ['F', 'E', 'D', 'C', 'B', 'A']

// Grade lines on the one-sided 95% Wilson bound, and the samples each grade needs.
const LINES = { E: 0.5, D: 0.6, C: 0.7, B: 0.8, A: 0.9 }
const MIN_SAMPLES = { E: 3, D: 5, C: 8, B: 12, A: 30 }
const Z = 1.645
// The weighted grade counts completion above fit; the weaker dimension caps the result one grade up.
const WEIGHTS = { completion: 0.6, fit: 0.4 }

const rank = grade => GRADES.indexOf(grade)

export function wilson(passed, samples) {
  if (samples === 0) return { lower: 0, upper: 1 }
  const share = passed / samples
  const scale = 1 + (Z * Z) / samples
  const center = (share + (Z * Z) / (2 * samples)) / scale
  const half = (Z * Math.sqrt((share * (1 - share)) / samples + (Z * Z) / (4 * samples * samples))) / scale
  return { lower: Math.max(0, center - half), upper: Math.min(1, center + half) }
}

function gradeAt(bound, samples = Number.POSITIVE_INFINITY) {
  let grade = 'F'
  for (const name of GRADES.slice(1)) {
    if (bound >= LINES[name] && samples >= MIN_SAMPLES[name]) grade = name
  }
  return grade
}

const oneUp = grade => GRADES[Math.min(rank(grade) + 1, GRADES.length - 1)]

const lowerOf = (grade, other) => (rank(grade) < rank(other) ? grade : other)

// The composite: the lower of the weighted bound's grade and the weaker dimension's grade plus one.
// The lower bound also needs each grade's minimum samples; the upper bound does not, because a
// small record cannot prove that a Bot is worse than its grade.
function composite(completion, fit, bound) {
  const weighted = WEIGHTS.completion * completion[bound] + WEIGHTS.fit * fit[bound]
  const weakest = gradeAt(Math.min(completion[bound], fit[bound]))
  const byWeight = gradeAt(weighted)
  return lowerOf(byWeight, oneUp(weakest))
}

// `cappedBy` names the weaker dimension when the short-board rule decides the grade (the weaker
// dimension's grade plus one is what the Bot got), and null when the weighted bound decides.
// It is a key, not a sentence: the view words it.
export function gradeOf(completionPassed, completionN, fitPassed, fitN) {
  const completion = wilson(completionPassed, completionN)
  const fit = wilson(fitPassed, fitN)
  const samples = Math.min(completionN, fitN)
  const byWeight = gradeAt(WEIGHTS.completion * completion.lower + WEIGHTS.fit * fit.lower, samples)
  const capped = oneUp(gradeAt(Math.min(completion.lower, fit.lower), samples))
  const letter = lowerOf(byWeight, capped)
  const cappedBy = rank(capped) < rank(byWeight) ? (completion.lower <= fit.lower ? 'completion' : 'fit') : null
  return { letter, cappedBy, completion, fit }
}

// What is missing for the next grade, as keys for the view to word: more samples in a dimension,
// a dimension's bound below the line, or the next grade not being open yet.
export function nextGrade(letter, dims) {
  const index = rank(letter)
  if (index >= GRADES.length - 1) return { letter: 'S', need: [{ kind: 'closed' }] }
  const target = GRADES[index + 1]
  const need = []
  for (const dim of dims) {
    if (dim.samples < MIN_SAMPLES[target]) need.push({ kind: 'samples', dim: dim.key, left: MIN_SAMPLES[target] - dim.samples })
    else if (dim.lower < LINES[target]) need.push({ kind: 'bound', dim: dim.key, lower: dim.lower, line: LINES[target] })
  }
  return { letter: target, need }
}

// The grade as a state: it rises on the lower bound of real evidence and falls one grade at a time
// on the upper bound, so one failure does not drop a Bot and one success does not lift it.
// The start grade adds pseudo-counts (its minimum samples, all passed) to the upper bound only.
export function stepGrade(current, completionPassed, completionN, fitPassed, fitN, start = 'F') {
  const samples = Math.min(completionN, fitN)
  const real = { completion: wilson(completionPassed, completionN), fit: wilson(fitPassed, fitN) }
  const lower = lowerOf(
    gradeAt(WEIGHTS.completion * real.completion.lower + WEIGHTS.fit * real.fit.lower, samples),
    oneUp(gradeAt(Math.min(real.completion.lower, real.fit.lower), samples)))
  if (rank(lower) > rank(current)) return lower
  const pseudo = MIN_SAMPLES[start] ?? 0
  const upper = composite(wilson(completionPassed + pseudo, completionN + pseudo), wilson(fitPassed + pseudo, fitN + pseudo), 'upper')
  if (current === 'F') return current
  const below = GRADES[rank(current) - 1]
  return rank(upper) < rank(current) && completionN >= MIN_SAMPLES[below] ? below : current
}
