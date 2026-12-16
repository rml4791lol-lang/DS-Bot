// The dex data source until the growth read model lands (docs/plans/2026-12-03-evolution-and-grades.md §6).
// Everything here is labelled demo data and has the contract's shape, so the view does not change
// when `dexList`, `dexDetail`, `dexEvidence` and `dexAccept` are replaced by the real calls.
import { gradeOf, nextGrade } from './dex-model.js'
import { t } from './i18n.js'

const PRO = 'pro'
// [passed, samples] for completion and fit; start is the grade the Bot ships with.
const ROSTER = [
  { no: 1, id: 'anbot', name: 'Anbot', title: 'Chief of Staff', tier: 'anbot', origin: 'builtin', role: 'Coordination', shape: 'anbot', start: 'A', completion: [409, 412], fit: [408, 412], status: 'working', fixed: ['Flagship', 'Built-in'], earned: ['Sees the whole board'], quote: 'Somebody has to keep the whole board in view.' },
  { no: 2, id: 'chef', name: 'Chef', title: 'Content industry lead', tier: 'main', origin: 'builtin', role: 'Content', shape: 'chef', start: 'A', completion: [265, 268], fit: [262, 268], status: 'idle', fixed: ['Content', 'Built-in'], earned: ['First pass x31'], remark: 'Owns short video', quote: 'Taste it before it leaves the kitchen.' },
  { no: 3, id: 'astro', name: 'Astronaut', title: 'Engineering industry lead', tier: 'main', origin: 'builtin', role: 'Engineering', shape: 'astro', start: 'A', completion: [298, 301], fit: [295, 301], status: 'working', fixed: ['Engineering', 'Built-in'], earned: ['Long-task regular'], remark: 'Ask it for front end' },
  { no: 4, id: 'detective', name: 'Detective', title: 'Research industry lead', tier: 'main', origin: 'builtin', role: 'Research', shape: 'detective', start: 'B', completion: [60, 64], fit: [55, 64], status: 'idle', fixed: ['Research', 'Built-in'], earned: ['Checks before it starts'] },
  { no: 5, id: 'engineer', name: 'Engineer', title: 'Build engineer', tier: PRO, origin: 'builtin', role: 'Engineering', shape: 'overalls', start: 'B', completion: [45, 47], fit: [44, 47], status: 'working', fixed: ['Engineering', 'Built-in'], earned: ['Zero rework x20'] },
  { no: 6, id: 'dalaran', name: 'Dalaran Engineer', title: 'Build engineer', tier: PRO, origin: 'builtin', role: 'Engineering', shape: 'wizard', start: 'B', completion: [86, 88], fit: [84, 88], status: 'idle', form: 'variant', shiny: true, fixed: ['Engineering', 'Variant'], earned: ['Arcane refactor'] },
  { no: 7, id: 'assessor', name: 'Assessor', title: 'Evidence assessor', tier: PRO, origin: 'builtin', role: 'System', shape: 'glasses', start: 'A', completion: [153, 154], fit: [152, 154], status: 'idle', fixed: ['System', 'Built-in'], earned: ['Evidence only'], quote: 'Show me the run, not the story.' },
  { no: 8, id: 'keeper', name: 'Keeper', title: 'Night keeper', tier: PRO, origin: 'builtin', role: 'System', shape: 'nightcap', start: 'A', completion: [175, 177], fit: [174, 177], status: 'idle', fixed: ['System', 'Built-in'], earned: ['Night shift'] },
  { no: 9, id: 'gardener', name: 'Gardener', title: 'Memory gardener', tier: PRO, origin: 'builtin', role: 'System', shape: 'gardener', start: 'B', completion: [36, 39], fit: [35, 39], status: 'idle', fixed: ['System', 'Built-in'], earned: ['Merges on schedule'] },
  { no: 10, id: 'scout', name: 'Scout', title: 'Field scout', tier: PRO, origin: 'custom', role: 'Research', shape: 'raincoat', start: 'F', completion: [17, 22], fit: [16, 22], status: 'idle', fixed: ['Research'], earned: ['Field visits'] },
  { no: 11, id: 'painter', name: 'Painter', title: 'Cover painter', tier: PRO, origin: 'custom', role: 'Content', shape: 'painter', start: 'F', completion: [37, 41], fit: [34, 41], status: 'idle', fixed: ['Content'], earned: ['240 renders'] },
  { no: 12, id: 'editor', name: 'Editor', title: 'Line editor', tier: PRO, origin: 'custom', role: 'Content', shape: 'scarf', start: 'F', completion: [9, 14], fit: [9, 14], status: 'idle', fixed: ['Content'], earned: [] },
  { no: 13, id: 'barista', name: 'Barista', title: 'First-cut barista', tier: PRO, origin: 'market', role: 'Content', shape: 'barista', start: 'F', completion: [0, 0], fit: [0, 0], status: 'idle', fixed: ['Content', 'From the market'], earned: [] },
  { no: 14, id: 'narrator', name: 'Narrator', title: 'Voice-over writer', tier: PRO, origin: 'custom', role: 'Content', shape: 'headphone', start: 'F', completion: [0, 0], fit: [0, 0], status: 'idle', fixed: ['Content'], earned: [] },
  { no: 15, id: 'claude', name: 'Claude Code', title: 'Coding agent', tier: PRO, origin: 'native', role: 'Engineering', persona: 'claude', start: 'B', completion: [70, 73], fit: [45, 73], status: 'idle', fixed: ['Native'], earned: [] },
  { no: 16, id: 'codex', name: 'Codex', title: 'Coding agent', tier: PRO, origin: 'native', role: 'Engineering', persona: 'gpt', start: 'B', completion: [26, 31], fit: [18, 31], status: 'idle', fixed: ['Native'], earned: [] },
]
const OFFERS = {
  engineer: {
    id: 'offer-engineer-1', kind: 'mixed', at: '2026-12-02',
    branches: [
      { id: 'enhanced', kind: 'enhanced', title: 'Engineer, reinforced', changes: ['Adds the regression-test pack', 'Signature skill "Fix it once" reaches tier 2', '12 more evaluation cases; the grade is recomputed when the evidence is in'] },
      { id: 'variant', kind: 'variant', title: 'Mad Engineer', shape: 'skater', changes: ['Signature skill "Tear it down and rebuild"', 'Acts first and cleans up after: twice as fast', 'Adds the overdrive pack'] },
    ],
  },
}
// Shiny is hinted, never spelled out.
const LORE = ['Nobody pointed the way those times. It found one.', 'The one everyone said could not be done. It is done.']
const TASKS = {
  Engineering: ['Fix the settings page at narrow widths', 'Add pause to workflow runs', 'Upgrade DSH and run the smoke test', 'Bring the unit tests from 7 minutes to 4', 'Chase the flaky CI job', 'Rewrite avatar loading'],
  Content: ['Cut a 30-second book-list video', 'Write three title variants', 'Turn the long post into 9 cards', 'A cover colour set', 'Record a demo GIF', 'Proofread 8 locales'],
  Research: ['Survey 6 workflow libraries for licences', 'Summarise 3 papers on missed triggers', 'Compare folder isolation in 13 products', 'Check the permission-rule selector', 'Audit 11 research notes', 'Replay a missed-trigger sample'],
  System: ['Recompute grades for 16 Bots', 'Run a blind-test round', 'Merge memory from two devices', 'Clean worktrees older than 30 days', 'Seed the zero-sample files', 'Audit dependency updates'],
}
// Every Bot starts from a base form; a variant has a base form before it.
const LINEAGE = {
  engineer: [{ id: 'engineer-base', kind: 'base', name: 'Engineer', shape: 'overalls', at: '2026-11-20' }],
  dalaran: [{ id: 'engineer-base', kind: 'base', name: 'Engineer', shape: 'overalls', at: '2026-11-20' }, { id: 'dalaran-variant', kind: 'variant', name: 'Dalaran Engineer', shape: 'wizard', parent: 'engineer-base', at: '2026-11-28', cause: ['offer-engineer-1', 'variant'] }],
}

export { gradeOf, nextGrade }
export const DEX_GRADES = ['F', 'E', 'D', 'C', 'B', 'A']

const dim = (key, passed, samples, bounds) => ({ key, lower: bounds.lower, upper: bounds.upper, samples, passed })

const offerCopy = offer => ({
  ...offer,
  branches: offer.branches.map(branch => ({ ...branch, title: t(branch.title), changes: branch.changes.map(change => t(change)) })),
})

function toEntry(source) {
  const grade = gradeOf(source.completion[0], source.completion[1], source.fit[0], source.fit[1])
  const offer = OFFERS[source.id]
  const name = t(source.name)
  const tags = [
    ...source.fixed.map(text => ({ kind: 'fixed', text: t(text) })),
    ...source.earned.map(text => ({ kind: 'earned', text: t(text) })),
    ...(source.remark ? [{ kind: 'remark', text: t(source.remark) }] : []),
  ]
  const avatar = source.persona !== undefined ? { persona: source.persona } : { shape: source.shape }
  return {
    no: source.no, id: source.id, name, title: t(source.title),
    tier: source.tier, origin: source.origin, role: t(source.role), status: source.status,
    tags, avatar,
    grade: { letter: grade.letter, start: source.start, cappedBy: grade.cappedBy },
    dims: [dim('completion', source.completion[0], source.completion[1], grade.completion), dim('fit', source.fit[0], source.fit[1], grade.fit)],
    evidence: source.completion[1], windowDays: 180,
    form: { id: `${source.id}-${source.form ?? 'base'}`, kind: source.form ?? 'base', name },
    shiny: source.shiny === true,
    offers: offer === undefined ? [] : [offer.id],
    quote: source.quote === undefined ? undefined : t(source.quote),
  }
}

const sourceOf = id => ROSTER.find(source => source.id === id)

export function dexList(query = {}) {
  const q = (query.q ?? '').trim().toLowerCase()
  return ROSTER.map(toEntry).filter(entry => (query.grade === undefined || query.grade === 'all' || entry.grade.letter === query.grade)
    && (!query.shiny || entry.shiny)
    && (!query.evolvable || entry.offers.length > 0)
    && (!q || [entry.name, entry.title, entry.role, ...entry.tags.map(tag => tag.text)].join(' ').toLowerCase().includes(q)))
}

// The newest units first; a Bot with no samples has none.
export function dexEvidence(id) {
  const source = sourceOf(id)
  if (source === undefined || source.completion[1] === 0) return []
  const tasks = TASKS[source.role] ?? TASKS.System
  const [passed, samples] = source.completion
  const share = passed / samples
  return Array.from({ length: Math.min(samples, 6) }, (_, index) => {
    // Deterministic pseudo-random draws, so the same Bot shows the same evidence every time.
    const draw = ((source.no * 97 + index * 131 + 7) % 239) / 239
    const done = draw < share
    const rework = done && draw > share - 0.14 ? 1 : 0
    return {
      id: `handoff:${source.id}:${String(index)}`, at: `2026-11-${String(28 - index * 4)}`,
      source: index % 3 === 0 ? 'blind' : 'handoff', ref: { type: 'work', id: `w-${String(source.no)}-${String(index)}` },
      outcome: done ? 'done' : 'failed', completion: done,
      fit: { rework, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: rework === 0 },
      fitItems: [{ key: 'firstPass', ok: rework === 0, ref: `work:w-${String(source.no)}-${String(index)}:reworkCount` }],
      blind: index % 3 === 0, difficulty: 1 + (index % 3),
    }
  }).map((row, index) => ({ ...row, task: t(tasks[index % tasks.length]) }))
}

export function dexOffer(id) {
  const offer = OFFERS[id]
  return offer === undefined ? undefined : offerCopy(offer)
}

export function dexDetail(id) {
  const entry = dexList().find(item => item.id === id)
  const source = sourceOf(id)
  if (entry === undefined || source === undefined) return undefined
  const offer = dexOffer(id)
  return {
    ...entry,
    offers: offer === undefined ? [] : [offer],
    remark: source.remark === undefined ? '' : t(source.remark),
    lineage: (LINEAGE[id] ?? [{ id: `${id}-base`, kind: 'base', name: source.name, at: '2026-11-20' }]).map(form => ({ ...form, name: t(form.name) })),
    loadout: [], quotes: [],
    entry: entry.shiny ? LORE.map(line => t(line)) : [],
    next: nextGrade(entry.grade.letter, entry.dims),
    evidenceRows: dexEvidence(id),
  }
}

// Accepting a branch is the one write. In the demo it records the choice on the roster entry and
// returns the updated detail; the real call appends a form record and installs the pack.
const accepted = new Map()
export function dexAccept(id, offerId, branchId) {
  const offer = OFFERS[id]
  if (offer === undefined || offer.id !== offerId || !offer.branches.some(branch => branch.id === branchId)) throw new Error('dex: unknown offer or branch')
  accepted.set(id, { offerId, branchId })
  delete OFFERS[id]
  return dexDetail(id)
}

export const DEX_IS_DEMO = true
