// The dex page: a Conversation View that fills the main area while the sidebar stays where it is.
// Three levels: the wall of every Bot, one Bot up close, and the evolution invitation.
// The rules are in docs/plans/2026-12-03-evolution-and-grades.md. The view reads one shape only
// (the dex contract); dex-demo.js provides it with labelled demo data until the growth read
// model lands and takes its place.
import { createElement as h, Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { BotMark } from './mark.js'
import { ANBOT_MARKS } from './marks/anbot-assets.js'
import { PERSONA_AVATARS } from './marks/personas.js'
import { SearchIcon, StarLineIcon, CheckIcon, ChevronRightIcon, PencilIcon } from './icons.js'
import { t } from './i18n.js'
import { DEX_GRADES, DEX_IS_DEMO, dexAccept, dexDetail, dexList } from './dex-demo.js'

const word = (table, key) => (table[key] ? table[key]() : '')
const TIER = { anbot: () => t('Flagship'), main: () => t('Industry lead'), pro: () => t('Pro Bot') }
const ORIGIN = { builtin: () => t('Built-in'), native: () => t('Native agent'), market: () => t('From the market'), custom: () => t('Custom') }
const DIM = { completion: () => t('Completion'), fit: () => t('Fit') }
const KIND = { base: () => t('Base'), enhanced: () => t('Reinforced'), variant: () => t('Variant'), shiny: () => t('Shiny') }
const statusWord = working => (working ? t('Working') : t('Idle'))

// What is missing for the next grade; a closed grade says so and nothing else.
const nextLine = next => (next.need.every(need => need.kind === 'closed') ? t('{grade} is not open yet', { grade: next.letter })
  : t('To {grade}: {need}', { grade: next.letter, need: next.need.map(need => (need.kind === 'samples'
    ? t('{dim}: {count} more samples', { dim: word(DIM, need.dim), count: need.left })
    : t('{dim}: bound {lower} below {line}', { dim: word(DIM, need.dim), lower: need.lower.toFixed(2), line: need.line.toFixed(2) }))).join(', ') }))

// The face: a persona avatar for a native agent, else the Bot's own mark. A persona blinks on hover.
function Face({ entry, size, state = 'idle' }) {
  const persona = PERSONA_AVATARS[entry.avatar?.persona]
  const shiny = entry.shiny ? '' : undefined
  if (persona !== undefined) {
    return h('span', { className: 'bt-dex-face', 'data-shiny': shiny, style: { width: size, height: size } },
      h('img', { src: persona.open, alt: '', draggable: false }))
  }
  const look = entry.avatar?.shape !== undefined && ANBOT_MARKS[entry.avatar.shape] !== undefined
    ? { id: entry.id, avatar: { shape: entry.avatar.shape } }
    : { id: entry.id }
  return h('span', { className: 'bt-dex-face', 'data-shiny': shiny, style: { width: size, height: size } },
    h(BotMark, { bot: look, size, state, live: false }))
}

// The grade letter in a ring. The ring is the weaker dimension's lower bound, so it shows how far
// the grade is from being proved; it never shows a made-up "experience" percentage.
function GradeMark({ entry, large = false }) {
  const weakest = Math.min(...entry.dims.map(dim => dim.lower))
  const lap = 125.66
  const started = entry.grade.start !== 'F' && entry.grade.start !== undefined
  return h('span', { className: large ? 'bt-dex-grade lg' : 'bt-dex-grade', 'data-g': entry.grade.letter, role: 'img',
    'aria-label': entry.evidence === 0 ? t('Grade {grade}, no samples yet', { grade: entry.grade.letter })
      : entry.grade.cappedBy === null ? t('Grade {grade}', { grade: entry.grade.letter })
      : t('Grade {grade}, capped by {dim}', { grade: entry.grade.letter, dim: word(DIM, entry.grade.cappedBy) }) },
    h('svg', { viewBox: '0 0 44 44', 'aria-hidden': true },
      h('circle', { cx: 22, cy: 22, r: 20 }),
      h('circle', { className: 'ring', cx: 22, cy: 22, r: 20, strokeDasharray: `${(weakest * lap).toFixed(2)} ${lap}` })),
    h('b', null, entry.grade.letter),
    started ? h('i', { className: 'bt-dex-start', title: t('Started at {grade}; it moves on evidence', { grade: entry.grade.start }) }, t('start {grade}', { grade: entry.grade.start })) : null)
}

function Tag({ tag }) {
  const kind = tag.kind === 'earned' ? ' earned' : tag.kind === 'remark' ? ' remark' : ''
  return h('span', { className: `bt-dex-tag${kind}` }, tag.kind === 'remark' ? h(PencilIcon) : null, tag.text)
}

// The wall: one card per Bot, the character first. The second line is the title, and the Bot's
// quote while the pointer rests on it.
function Wall({ rows, selected, onOpen }) {
  return h('div', { className: 'bt-dex-grid' }, rows.map(entry => {
    const working = entry.status === 'working'
    return h('button', {
      key: entry.id, type: 'button', className: 'bt-dex-card', 'aria-pressed': selected === entry.id,
      'aria-label': `${entry.name}, ${t('Grade {grade}', { grade: entry.grade.letter })}`, onClick: () => onOpen(entry.id),
    },
      h('span', { className: 'bt-dex-fig' },
        h(Face, { entry, size: 96, state: working ? 'working' : 'idle' }),
        h('span', { className: 'bt-dex-stamp', 'data-g': entry.grade.letter, 'aria-hidden': true }, entry.grade.letter),
        entry.shiny ? h('span', { className: 'bt-dex-spark', title: t('Shiny') }, h(StarLineIcon)) : null,
        h('span', { className: 'bt-dex-live', 'data-state': working ? 'working' : 'idle', title: statusWord(working) })),
      h('b', { className: 'bt-dex-name' }, entry.name),
      h('span', { className: 'bt-dex-sub' },
        h('small', { title: entry.title }, entry.title),
        entry.quote ? h('i', { title: entry.quote }, entry.quote) : null),
      entry.offers.length > 0 ? h('span', { className: 'bt-dex-evolve' }, h(StarLineIcon), t('Can evolve')) : null)
  }))
}

// The dense layout: one row per Bot, sortable by grade and by evidence.
function Roster({ rows, selected, onOpen, sort, onSort }) {
  const rank = grade => DEX_GRADES.indexOf(grade)
  const sorted = [...rows].sort((a, b) => (rank(a.grade.letter) - rank(b.grade.letter)) * (sort.grade === 'desc' ? -1 : 1)
    || (a.evidence - b.evidence) * (sort.evidence === 'desc' ? -1 : 1))
  const sortButton = (field, label) => h('button', {
    type: 'button', className: 'bt-dex-sort', 'aria-sort': sort[field] === 'desc' ? 'descending' : 'ascending', onClick: () => onSort(field),
  }, label, h(ChevronRightIcon))
  return h('table', { className: 'bt-dex-table' },
    h('thead', null, h('tr', null,
      h('th', null, t('No.')), h('th', null, t('Bot')), h('th', null, sortButton('grade', t('Grade'))),
      h('th', null, t('Tags')), h('th', null, t('Origin')), h('th', null, t('Status')), h('th', { className: 'num' }, sortButton('evidence', t('Evidence'))))),
    h('tbody', null, sorted.map(entry => h('tr', {
      key: entry.id, tabIndex: 0, className: 'bt-dex-row', 'aria-pressed': selected === entry.id,
      onClick: () => onOpen(entry.id),
      onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(entry.id) } },
    },
      h('td', null, h('span', { className: 'bt-dex-no' }, `№${String(entry.no).padStart(3, '0')}`)),
      h('td', null, h('span', { className: 'bt-dex-cellbot' }, h(Face, { entry, size: 30 }),
        h('span', { className: 'bt-dex-who' }, h('b', null, entry.name), h('small', null, entry.title)))),
      h('td', null, h('span', { className: 'bt-dex-cellgrade' }, h('span', { className: 'bt-dex-letter', 'data-g': entry.grade.letter }, entry.grade.letter))),
      h('td', null, h('span', { className: 'bt-dex-tags' }, entry.tags.filter(tag => tag.kind !== 'remark').slice(0, 2).map((tag, index) => h(Tag, { key: `${tag.kind}-${String(index)}`, tag })))),
      h('td', { className: 'bt-dex-origin' }, word(ORIGIN, entry.origin)),
      h('td', null, h('span', { className: 'bt-dex-status', 'data-state': entry.status }, h('i', { 'aria-hidden': true }), statusWord(entry.status === 'working'))),
      h('td', { className: 'num' }, entry.evidence)))))
}

function EvidenceList({ rows }) {
  if (rows.length === 0) return h('p', { className: 'bt-dex-none' }, t('No evidence in this dimension yet'))
  return h('ul', { className: 'bt-dex-evidence' }, rows.map(row => h('li', { key: row.id, 'data-bad': row.completion === false ? '' : undefined },
    h(CheckIcon),
    h('span', { className: 'bt-dex-evtext' }, row.blind ? t('Blind test') : t('Hand-off'), row.fit.rework > 0 ? ` · ${t('reworked')}` : ''),
    h('span', { className: 'bt-dex-evfit' }, row.fit.ok === null ? '—' : row.fit.ok ? t('fit clean') : t('fit not clean')),
    h('time', null, row.at))))
}

// One Bot up close: the character on its pedestal, its grade and what the grade rests on, its
// tags, its forms, and the evolution invitation when the Host has offered one.
function Specimen({ entry, onInvite }) {
  const [openDim, setOpenDim] = useState(null)
  const [editing, setEditing] = useState(false)
  const [remark, setRemark] = useState(entry.remark)
  useEffect(() => { setOpenDim(null); setEditing(false); setRemark(entry.remark) }, [entry.id])
  const working = entry.status === 'working'
  const tags = entry.tags.filter(tag => tag.kind !== 'remark')
  const remarkTag = entry.tags.find(tag => tag.kind === 'remark')
  const last = entry.lineage.length - 1
  const rowsFor = dim => (entry.evidenceRows ?? []).filter(row => dim.key === 'completion' || row.fit.ok !== null)
  const count = entry.evidence === 0 ? t('No samples') : t('{count} evidence', { count: entry.evidence })
  return h('aside', { className: 'bt-dex-specimen', 'aria-label': t('Bot details') },
    h('div', { key: entry.id, className: 'bt-dex-sheet' },
      h('div', { className: 'bt-dex-hero' },
        h('div', { className: 'bt-dex-pedestal', 'data-g': entry.grade.letter },
          h(Face, { entry, size: 150, state: working ? 'working' : 'idle' }),
          working ? h('span', { className: 'bt-dex-live lg', 'data-state': 'working', title: statusWord(true) }) : null),
        h('div', { className: 'bt-dex-id' },
          h('h3', null, entry.name),
          h('p', { className: 'bt-dex-line' }, `${entry.title} · ${word(TIER, entry.tier)}`),
          h('p', { className: 'bt-dex-line dim' }, `${word(ORIGIN, entry.origin)} · ${statusWord(working)}`),
          h('div', { className: 'bt-dex-gradeblock' }, h(GradeMark, { entry, large: true }),
            h('div', null,
              h('b', null, count),
              h('p', null, entry.evidence === 0 ? t('Zero samples is F. Three verified tasks take it to E.') : t('Last {days} days. Every number opens its evidence.', { days: entry.windowDays })),
              entry.next.need.length > 0 ? h('p', { className: 'bt-dex-next' }, nextLine(entry.next)) : null)))),
      entry.quote ? h('p', { className: 'bt-dex-quote' }, entry.quote) : null,
      h('div', { className: 'bt-dex-dimlist' }, entry.dims.map(dim => h('div', { key: dim.key, className: 'bt-dex-dimrow' },
        h('button', {
          type: 'button', className: 'bt-dex-dimbutton', 'data-zero': dim.samples === 0 ? '' : undefined, 'aria-expanded': openDim === dim.key,
          onClick: () => setOpenDim(openDim === dim.key ? null : dim.key),
        },
          h('span', null, DIM[dim.key]()),
          h('span', { className: 'bt-dex-bar', 'aria-hidden': true }, h('i', { style: { '--v': `${dim.lower * 100}%` } })),
          h('em', null, dim.samples === 0 ? '—' : String(Math.round(dim.lower * 100)))),
        openDim === dim.key ? h(EvidenceList, { rows: rowsFor(dim) }) : null))),
      h('section', { className: 'bt-dex-sec' },
        h('div', { className: 'bt-dex-kv' }, h('span', null, t('Tags')),
          h('div', { className: 'bt-dex-tags' }, tags.length > 0 ? tags.map((tag, index) => h(Tag, { key: `${tag.kind}-${String(index)}`, tag })) : h('span', { className: 'bt-dex-tag' }, t('None yet')))),
        h('div', { className: 'bt-dex-kv' }, h('span', null, t('Remark')),
          editing
            ? h('input', {
              className: 'bt-dex-input', defaultValue: remark, maxLength: 40, 'aria-label': t('Remark'), autoFocus: true,
              onKeyDown: event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = remark; event.currentTarget.blur() } },
              onBlur: event => { setRemark(event.currentTarget.value.trim()); setEditing(false) },
            })
            : h('button', { type: 'button', className: 'bt-dex-tag remark as-button', onClick: () => setEditing(true) }, h(PencilIcon), remarkTag?.text || t('Add a remark')))),
      h('section', { className: 'bt-dex-sec' }, h('h4', null, t('Form')),
        h('div', { className: 'bt-dex-family' }, entry.lineage.map((form, index) => h(Fragment, { key: form.id },
          index > 0 ? h(ChevronRightIcon, { className: 'bt-dex-arrow' }) : null,
          h('span', { className: 'bt-dex-step', 'data-last': index === last ? '' : undefined },
            h(Face, { entry: { id: form.id, avatar: index === last ? entry.avatar : form.persona !== undefined ? { persona: form.persona } : form.shape !== undefined ? { shape: form.shape } : undefined }, size: 34 }),
            h('span', null, h('b', null, form.name), h('small', null, word(KIND, form.kind)))))))),
      entry.shiny ? h('section', { className: 'bt-dex-sec' },
        h('h4', null, t('Form'), ' ', h('span', { className: 'bt-dex-flag shiny' }, t('Shiny'))),
        h('div', { className: 'bt-dex-lore' }, entry.entry.map((line, index) => h('p', { key: String(index) }, line)))) : null,
      entry.offers.length > 0 ? h('div', { className: 'bt-dex-invite' }, h(StarLineIcon),
        h('p', null, h('b', null, t('Ready to evolve')), h('br'), t('{count} branches to choose from', { count: entry.offers[0].branches.length })),
        h('button', { type: 'button', className: 'bt-dex-btn', onClick: onInvite }, t('See the branches'))) : null))
}

// The evolution invitation: pick a branch, confirm (it cannot be undone), see the result.
function InviteDialog({ entry, onEvolve, onClose }) {
  const [step, setStep] = useState('pick')
  const [picked, setPicked] = useState(null)
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') { onClose(); return }
      if (event.key !== 'Tab') return
      const items = [...(ref.current?.querySelectorAll('button:not([disabled]), input:not([disabled])') ?? [])]
      if (items.length === 0) return
      const first = items[0]
      const last = items.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const branches = entry.offers[0]?.branches ?? []
  const shaped = branch => (branch.shape === undefined ? entry : { ...entry, avatar: { shape: branch.shape }, shiny: false })
  const confirm = () => { onEvolve(entry.offers[0].id, picked.id); setStep('done') }
  const body = step === 'pick'
    ? [h('h2', { key: 'title', id: 'bt-dex-dlg-title' }, t('{name} can evolve', { name: entry.name })),
      h('p', { key: 'lead', className: 'bt-dex-lead' }, t('Pick a direction, or stay as you are. Each branch says what changes.')),
      h('span', { key: 'warn', className: 'bt-dex-warn' }, t('Evolution cannot be undone')),
      h('div', { key: 'branches', className: 'bt-dex-branches' }, branches.map(branch => h('section', { key: branch.id, className: 'bt-dex-branch', 'aria-label': branch.title },
        h('div', { className: 'bt-dex-branchhead' }, h(Face, { entry: shaped(branch), size: 56 }),
          h('span', { className: 'bt-dex-branchid' }, h('b', null, branch.title), h('span', { className: `bt-dex-tag${branch.kind === 'variant' ? ' earned' : ''}` }, word(KIND, branch.kind)))),
        h('ul', null, branch.changes.map((change, index) => h('li', { key: String(index) }, change))),
        h('button', { type: 'button', className: 'bt-dex-btn', onClick: () => { setPicked(branch); setStep('confirm') } }, t('Choose this'))))),
      h('div', { key: 'foot', className: 'bt-dex-dialogfoot' }, h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: onClose }, t('Cancel')))]
    : step === 'confirm'
      ? [h('h2', { key: 'title', id: 'bt-dex-dlg-title' }, t('Evolve into "{name}"?', { name: picked.title })),
        h('p', { key: 'text' }, picked.kind === 'variant'
          ? t('The name, the look and the abilities change. The name comes from the name library: you cannot change it, only add a remark.')
          : t('The name and the look stay. The capability pack, the skills and the evaluation are upgraded.')),
        h('span', { key: 'warn', className: 'bt-dex-warn' }, t('This step cannot be undone')),
        h('div', { key: 'foot', className: 'bt-dex-dialogfoot' },
          h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: () => setStep('pick') }, t('Let me think')),
          h('button', { type: 'button', className: 'bt-dex-btn primary', onClick: confirm }, t('Evolve')))]
      : h('div', { className: 'bt-dex-done' },
        h(Face, { entry: shaped(picked), size: 88 }),
        h('h2', { id: 'bt-dex-dlg-title' }, t('Evolution complete')),
        h('p', null, picked.kind === 'variant'
          ? t('The look is in place, and "{name}" is now a preset in the roster: new Bots can be made from it.', { name: picked.title })
          : t('{name} is still {name}; the capability pack and the evaluation are upgraded.', { name: entry.name })),
        h('p', null, t('The new evaluation evidence queues up; the grade is recomputed when it is in.')),
        h('button', { type: 'button', className: 'bt-dex-btn primary', onClick: onClose }, t('See it')))
  return h('div', { className: 'bt-dex-mask', onMouseDown: onClose },
    h('div', { ref, className: `bt-dex-dialog${step === 'done' ? ' done' : ''}`, role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'bt-dex-dlg-title', tabIndex: -1,
      onMouseDown: event => event.stopPropagation() }, body))
}

export function DexView() {
  const [grade, setGrade] = useState('all')
  const [shiny, setShiny] = useState(false)
  const [evolvable, setEvolvable] = useState(false)
  const [q, setQ] = useState('')
  const [layout, setLayout] = useState('cards')
  const [sort, setSort] = useState({ grade: 'desc', evidence: 'desc' })
  const [selected, setSelected] = useState(() => dexList()[0]?.id ?? null)
  const [inviting, setInviting] = useState(false)
  const query = useMemo(() => ({ grade, shiny, evolvable, q }), [grade, shiny, evolvable, q])
  const rows = useMemo(() => dexList(query), [query])
  const all = useMemo(() => dexList(), [])
  const counts = useMemo(() => DEX_GRADES.map(letter => all.filter(entry => entry.grade.letter === letter).length), [all])
  // A filter that hides the chosen Bot shows the first one it leaves, without moving the choice.
  const currentId = rows.some(entry => entry.id === selected) ? selected : (rows[0]?.id ?? null)
  const detail = useMemo(() => (currentId === null ? undefined : dexDetail(currentId)), [currentId])
  const dialog = inviting && detail !== undefined && detail.offers.length > 0 ? detail : undefined
  const toggleSort = field => setSort(state => ({ ...state, [field]: state[field] === 'desc' ? 'asc' : 'desc' }))
  const clear = () => { setGrade('all'); setShiny(false); setEvolvable(false); setQ('') }
  return h('div', { className: 'bt-dex', role: 'region', 'aria-label': t('Dex') },
    h('header', { className: 'bt-dex-head' },
      h('h2', null, t('Dex')), h('span', { className: 'bt-dex-count' }, t('{count} Bots', { count: all.length })),
      h('label', { className: 'bt-dex-search' }, h(SearchIcon),
        h('input', { type: 'search', value: q, placeholder: t('Find a name, title or tag'), 'aria-label': t('Find a name, title or tag'), onChange: event => setQ(event.target.value) })),
      h('div', { className: 'bt-dex-layouts', role: 'group', 'aria-label': t('Layout') },
        h('button', { type: 'button', 'aria-pressed': layout === 'cards', onClick: () => setLayout('cards') }, t('Cards')),
        h('button', { type: 'button', 'aria-pressed': layout === 'roster', onClick: () => setLayout('roster') }, t('Roster')))),
    h('div', { className: 'bt-dex-chips', role: 'group', 'aria-label': t('Filters') },
      h('button', { type: 'button', className: 'bt-dex-chip', 'aria-pressed': grade === 'all', onClick: () => setGrade('all') }, t('All grades')),
      DEX_GRADES.map((letter, index) => h('button', {
        key: letter, type: 'button', className: 'bt-dex-chip', 'aria-pressed': grade === letter, onClick: () => setGrade(grade === letter ? 'all' : letter),
        title: t('{count} Bots', { count: counts[index] }),
      }, letter)),
      h('span', { className: 'bt-dex-sep', 'aria-hidden': true }),
      h('button', { type: 'button', className: 'bt-dex-chip', 'aria-pressed': shiny, onClick: () => setShiny(!shiny) }, t('Shiny only')),
      h('button', { type: 'button', className: 'bt-dex-chip', 'aria-pressed': evolvable, onClick: () => setEvolvable(!evolvable) }, t('Can evolve'))),
    DEX_IS_DEMO ? h('p', { className: 'bt-dex-demo' }, t('Demo data. Grades and evidence are examples.')) : null,
    h('div', { className: 'bt-dex-stage' },
      h('div', { className: 'bt-dex-list' }, rows.length === 0
        ? h('div', { className: 'bt-dex-emptybox' }, h(SearchIcon), h('b', null, t('No Bot matches')), h('p', null, t('Change a filter, or clear them all.')),
          h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: clear }, t('Clear filters')))
        : layout === 'cards'
          ? h(Wall, { rows, selected: currentId, onOpen: setSelected })
          : h(Roster, { rows, selected: currentId, onOpen: setSelected, sort, onSort: toggleSort })),
      detail === undefined ? null : h(Specimen, { entry: detail, onInvite: () => setInviting(true) })),
    dialog === undefined ? null : h(InviteDialog, {
      entry: dialog, onClose: () => setInviting(false),
      onEvolve: (offerId, branchId) => { dexAccept(dialog.id, offerId, branchId) },
    }))
}

export const DEX_CSS = `
.bt-dex{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;container-type:inline-size;container-name:bt-dex;padding:16px 46px 0 22px;color:var(--bt-ink)}
.bt-dex-head{flex:none;display:flex;align-items:center;gap:10px;min-height:34px}
.bt-dex-head h2{margin:0;font-size:20px;line-height:24px;font-weight:600;letter-spacing:-.01em}
.bt-dex-count{color:var(--bt-ink-3);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums}
.bt-dex-search{margin-left:auto;flex:none;width:240px;height:30px;padding:0 10px;display:flex;align-items:center;gap:6px;border-radius:10px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink-3)}
.bt-dex-search svg{flex:none;width:14px;height:14px}
.bt-dex-search input{flex:1;min-width:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:12px;outline:none}
.bt-dex-search input::placeholder{color:var(--bt-ink-3)}
.bt-dex-search:focus-within,.bt-dex-layouts button:focus-visible,.bt-dex-btn:focus-visible,.bt-dex-card:focus-visible,.bt-dex-row:focus-visible,.bt-dex-dimbutton:focus-visible,.bt-dex-chip:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-dex-layouts{flex:none;display:flex;padding:2px;border-radius:10px;background:var(--bt-hover)}
.bt-dex-layouts button{height:26px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-dex-layouts button:hover{color:var(--bt-ink)}
.bt-dex-layouts button[aria-pressed=true]{background:var(--bt-main);color:var(--bt-ink);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-dex-chips{flex:none;display:flex;align-items:center;gap:2px;flex-wrap:wrap;padding:10px 0 4px}
.bt-dex-chip{height:28px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-dex-chip:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-dex-chip[aria-pressed=true]{background:var(--bt-active);color:var(--bt-ink)}
.bt-dex-sep{width:1px;height:16px;margin:0 6px;background:var(--bt-line-2)}
.bt-dex-demo{flex:none;margin:0;color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-stage{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 392px;gap:0 22px;padding-top:10px}
.bt-dex-list{min-width:0;min-height:0;overflow:auto;scrollbar-width:thin;padding:2px 4px 24px 2px}
.bt-dex-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(146px,1fr));gap:12px}
.bt-dex-card{position:relative;display:flex;flex-direction:column;align-items:center;gap:1px;min-width:0;padding:6px 10px 12px;border:0;border-radius:16px;background:var(--bt-card);color:var(--bt-ink);text-align:center;cursor:pointer;box-shadow:inset 0 0 0 .5px var(--bt-line);transition:box-shadow .14s ease,transform .2s cubic-bezier(.2,0,0,1),background-color .14s ease}
.bt-dex-card:hover{background:color-mix(in srgb,var(--bt-hover) 55%,var(--bt-card));box-shadow:inset 0 0 0 .5px var(--bt-line-2),0 12px 24px -18px rgba(0,0,0,.5);transform:translateY(-2px)}
.bt-dex-card[aria-pressed=true]{box-shadow:inset 0 0 0 1.5px var(--bt-ink)}
.bt-dex-card[aria-pressed=true]:hover{box-shadow:inset 0 0 0 1.5px var(--bt-ink),0 12px 24px -18px rgba(0,0,0,.5)}
.bt-dex-fig{position:relative;display:grid;place-items:center;width:100%;height:128px;margin-bottom:6px}
.bt-dex-fig::before{content:"";position:absolute;left:50%;bottom:14px;width:116px;height:96px;transform:translateX(-50%);border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--bt-ink) 9%,transparent),transparent);transition:opacity .2s ease}
.bt-dex-card:hover .bt-dex-fig::before,.bt-dex-card[aria-pressed=true] .bt-dex-fig::before{opacity:.55}
.bt-dex-fig .bt-dex-face{position:relative;z-index:1}
.bt-dex-face{position:relative;display:inline-block;flex:none;line-height:0;border-radius:50%}
.bt-dex-face>img{width:100%;height:100%;display:block;border-radius:50%;object-fit:contain}
.bt-dex-face[data-shiny]::after{content:"";position:absolute;inset:-3px;border-radius:50%;background:linear-gradient(135deg,transparent 32%,color-mix(in srgb,var(--bt-star) 55%,transparent) 50%,transparent 68%);pointer-events:none;animation:bt-dex-sheen 2.8s ease-in-out 1s infinite}
@keyframes bt-dex-sheen{0%,70%,100%{opacity:0}80%{opacity:1}90%{opacity:.2}}
.bt-dex-stamp{position:absolute;top:0;right:2px;z-index:2;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;border:1.5px solid var(--bt-ink);background:var(--bt-card);color:var(--bt-ink);font-size:11px;line-height:1;font-weight:600;font-variant-numeric:tabular-nums}
.bt-dex-stamp[data-g=E],.bt-dex-stamp[data-g=D],.bt-dex-stamp[data-g=C]{border-color:var(--bt-ink-3);color:var(--bt-ink-2)}
.bt-dex-stamp[data-g=F]{border-style:dashed;border-color:var(--bt-line-2);color:var(--bt-ink-3)}
.bt-dex-stamp[data-g=A]{box-shadow:0 0 0 3px color-mix(in srgb,var(--bt-accent) 16%,transparent)}
.bt-dex-spark{position:absolute;top:3px;left:2px;z-index:2;color:var(--bt-warn)}
.bt-dex-spark svg{width:12px;height:12px}
.bt-dex-live{position:absolute;left:6px;bottom:14px;z-index:2;width:7px;height:7px;border-radius:50%;background:var(--bt-line-2)}
.bt-dex-live[data-state=working]{background:var(--bt-green);box-shadow:0 0 0 3px color-mix(in srgb,var(--bt-green) 22%,transparent)}
.bt-dex-name{max-width:100%;font-size:13px;line-height:18px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-sub{display:grid;justify-items:center;max-width:100%}
.bt-dex-sub>*{grid-area:1/1;max-width:100%;font-size:11px;line-height:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity .14s ease}
.bt-dex-sub small{color:var(--bt-ink-3)}
.bt-dex-sub i{color:var(--bt-ink-2);font-style:italic;opacity:0}
.bt-dex-card:hover .bt-dex-sub small,.bt-dex-card:focus-visible .bt-dex-sub small{opacity:0}
.bt-dex-card:hover .bt-dex-sub i,.bt-dex-card:focus-visible .bt-dex-sub i{opacity:1}
.bt-dex-evolve{display:inline-flex;align-items:center;gap:3px;margin-top:5px;color:var(--bt-star);font-size:10px;line-height:12px}
.bt-dex-evolve svg{width:10px;height:10px}
.bt-dex-emptybox{display:flex;flex-direction:column;align-items:center;gap:6px;padding:64px 0;color:var(--bt-ink-3);text-align:center}
.bt-dex-emptybox svg{width:24px;height:24px}
.bt-dex-emptybox b{color:var(--bt-ink);font-size:13px}
.bt-dex-emptybox p{margin:0;font-size:11px}
.bt-dex-table{width:100%;border-collapse:collapse;font-size:12px}
.bt-dex-table th{padding:8px;text-align:left;color:var(--bt-ink-3);font-size:10px;font-weight:500;line-height:14px;white-space:nowrap;border-bottom:1px solid var(--bt-line)}
.bt-dex-table th.num,.bt-dex-table td.num{text-align:right;font-variant-numeric:tabular-nums}
.bt-dex-sort{display:inline-flex;align-items:center;gap:2px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer}
.bt-dex-sort svg{width:10px;height:10px;transform:rotate(90deg)}
.bt-dex-sort[aria-sort=descending] svg{transform:rotate(-90deg)}
.bt-dex-row{cursor:pointer;transition:background-color .12s ease}
.bt-dex-row:hover{background:var(--bt-hover)}
.bt-dex-row[aria-pressed=true]{background:var(--bt-active)}
.bt-dex-row td{padding:8px;border-bottom:1px solid var(--bt-line);vertical-align:middle}
.bt-dex-origin{white-space:nowrap}
.bt-dex-no{color:var(--bt-ink-3);font-size:10px;font-variant-numeric:tabular-nums;letter-spacing:.04em}
.bt-dex-cellbot{display:inline-flex;align-items:center;gap:8px;min-width:0}
.bt-dex-who{display:flex;flex-direction:column;min-width:0}
.bt-dex-who b{font-weight:500;white-space:nowrap}
.bt-dex-who small{color:var(--bt-ink-3);font-size:10px;line-height:14px;white-space:nowrap}
.bt-dex-letter{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;border:1.5px solid var(--bt-ink);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
.bt-dex-letter[data-g=E],.bt-dex-letter[data-g=D],.bt-dex-letter[data-g=C]{border-color:var(--bt-ink-3);color:var(--bt-ink-2)}
.bt-dex-letter[data-g=F]{border-style:dashed;border-color:var(--bt-line-2);color:var(--bt-ink-3)}
.bt-dex-status{display:inline-flex;align-items:center;gap:5px;color:var(--bt-ink-3);font-size:11px;white-space:nowrap}
.bt-dex-status i{width:5px;height:5px;border-radius:50%;background:var(--bt-line-2)}
.bt-dex-status[data-state=working]{color:var(--bt-green)}
.bt-dex-status[data-state=working] i{background:var(--bt-green)}
.bt-dex-tags{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.bt-dex-tag{display:inline-flex;align-items:center;gap:3px;max-width:100%;height:18px;padding:0 6px;border-radius:6px;background:var(--bt-tag-bg);color:var(--bt-tag-ink);font-size:10px;line-height:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-tag svg{flex:none;width:10px;height:10px}
.bt-dex-tag.earned{background:color-mix(in srgb,var(--bt-accent) 10%,transparent);color:var(--bt-accent)}
.bt-dex-tag.remark{color:var(--bt-ink-2);font-style:italic}
.bt-dex-tag.as-button{cursor:pointer}
.bt-dex-tag.as-button:hover{background:var(--bt-hover)}
.bt-dex-specimen{min-width:0;min-height:0;overflow:auto;scrollbar-width:thin;padding:0 2px 24px 0}
.bt-dex-sheet{animation:bt-dex-in .18s cubic-bezier(.2,0,0,1)}
@keyframes bt-dex-in{from{opacity:0;transform:translateY(6px)}}
.bt-dex-hero{display:grid;grid-template-columns:184px minmax(0,1fr);gap:14px;align-items:center}
.bt-dex-pedestal{position:relative;display:grid;place-items:center;height:196px}
.bt-dex-pedestal::before{content:"";position:absolute;width:184px;height:184px;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--bt-ink) 10%,transparent),transparent 74%)}
.bt-dex-pedestal::after{content:"";position:absolute;width:168px;height:168px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--bt-line-2)}
.bt-dex-pedestal[data-g=A]::after{box-shadow:inset 0 0 0 1px var(--bt-ink),0 0 0 4px color-mix(in srgb,var(--bt-accent) 12%,transparent)}
.bt-dex-pedestal .bt-dex-face{position:relative;z-index:1}
.bt-dex-live.lg{left:auto;right:26px;bottom:22px;width:10px;height:10px;box-shadow:0 0 0 3px var(--bt-main)}
.bt-dex-id{min-width:0}
.bt-dex-id h3{margin:0;font-size:20px;line-height:24px;font-weight:600;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-line{margin:2px 0 0;font-size:12px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-line.dim{color:var(--bt-ink-3);font-size:11px}
.bt-dex-gradeblock{display:grid;grid-template-columns:52px minmax(0,1fr);gap:12px;align-items:center;margin-top:12px}
.bt-dex-gradeblock b{display:block;font-size:13px;line-height:16px;font-weight:500}
.bt-dex-gradeblock p{margin:2px 0 0;color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-grade{position:relative;display:grid;place-items:center;width:34px;height:34px;flex:none}
.bt-dex-grade.lg{width:52px;height:52px}
.bt-dex-grade svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.bt-dex-grade circle{fill:none;stroke:var(--bt-line);stroke-width:2.2}
.bt-dex-grade circle.ring{stroke:var(--bt-ink-2);stroke-linecap:round;transition:stroke-dasharray .3s cubic-bezier(.2,0,0,1)}
.bt-dex-grade b{position:relative;font-size:13px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums}
.bt-dex-grade.lg b{font-size:22px;line-height:28px}
.bt-dex-grade[data-g=F] b{color:var(--bt-ink-3)}
.bt-dex-grade[data-g=A] circle.ring,.bt-dex-grade[data-g=A] b{color:var(--bt-ink);stroke:var(--bt-ink)}
.bt-dex-start{position:absolute;left:50%;bottom:-12px;transform:translateX(-50%);white-space:nowrap;color:var(--bt-ink-3);font-size:8px;line-height:10px;font-style:normal;letter-spacing:.02em}
.bt-dex-next{color:var(--bt-ink-2)!important}
.bt-dex-quote{position:relative;margin:14px 0 0;padding:10px 12px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink-2);font-size:12px;line-height:17px;font-style:italic}
.bt-dex-quote::before{content:"";position:absolute;top:-5px;left:40px;width:10px;height:10px;border-radius:4px;background:var(--bt-card);box-shadow:inset 1px 1px 0 0 var(--bt-line-2);transform:rotate(45deg)}
.bt-dex-dimlist{display:flex;flex-direction:column;gap:2px;margin:14px -6px 0}
.bt-dex-dimbutton{width:100%;display:grid;grid-template-columns:56px minmax(0,1fr) 24px;gap:8px;align-items:center;padding:6px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-dex-dimbutton:hover{background:var(--bt-hover)}
.bt-dex-dimbutton span:first-child{font-size:11px;line-height:14px}
.bt-dex-dimbutton[data-zero] span:first-child,.bt-dex-dimbutton[data-zero] em{color:var(--bt-ink-3)}
.bt-dex-bar{position:relative;height:5px;border-radius:999px;background:var(--bt-line);overflow:hidden}
.bt-dex-bar i{position:absolute;inset:0 auto 0 0;width:var(--v);border-radius:inherit;background:var(--bt-ink);opacity:.82}
.bt-dex-dimbutton em{font-style:normal;font-size:11px;line-height:14px;text-align:right;font-variant-numeric:tabular-nums}
.bt-dex-evidence{margin:0 0 6px;padding:4px 6px 6px 14px;display:flex;flex-direction:column;gap:4px;animation:bt-dex-in .14s cubic-bezier(.2,0,0,1)}
.bt-dex-evidence li{display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:6px;align-items:center;color:var(--bt-ink-2);font-size:10px;line-height:14px}
.bt-dex-evidence li svg{width:11px;height:11px;color:var(--bt-green)}
.bt-dex-evidence li[data-bad] svg{color:var(--bt-danger)}
.bt-dex-evfit{color:var(--bt-ink-3)}
.bt-dex-evidence time{grid-column:2;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-dex-none{margin:0 0 6px 14px;color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-sec{padding:12px 0;border-top:1px solid var(--bt-line)}
.bt-dex-sec:first-of-type{margin-top:14px}
.bt-dex-sec h4{margin:0 0 8px;color:var(--bt-ink-3);font-size:9px;line-height:12px;letter-spacing:.09em;text-transform:uppercase}
.bt-dex-kv{display:grid;grid-template-columns:48px minmax(0,1fr);gap:8px;align-items:start;margin-bottom:6px}
.bt-dex-kv:last-child{margin-bottom:0}
.bt-dex-kv>span{padding-top:2px;color:var(--bt-ink-3);font-size:10px;line-height:16px}
.bt-dex-kv .bt-dex-tag.as-button{height:22px;justify-self:start}
.bt-dex-input{width:100%;height:22px;padding:0 8px;border:0;border-radius:6px;background:var(--bt-main);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink);font:inherit;font-size:10px;outline:none}
.bt-dex-family{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.bt-dex-step{display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 4px;border-radius:999px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-dex-step[data-last]{background:var(--bt-active);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-dex-step>span:last-child{display:flex;flex-direction:column}
.bt-dex-step b{font-size:11px;line-height:14px;font-weight:500;white-space:nowrap}
.bt-dex-step small{color:var(--bt-ink-3);font-size:9px;line-height:12px;white-space:nowrap}
.bt-dex-arrow{width:11px;height:11px;color:var(--bt-ink-3)}
.bt-dex-flag.shiny{display:inline-flex;align-items:center;gap:3px;height:16px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--bt-star) 14%,transparent);color:var(--bt-warn);font-size:9px;line-height:10px;letter-spacing:0;text-transform:none}
.bt-dex-lore{margin-top:8px;padding:10px;border-radius:10px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-dex-lore p{margin:0;color:var(--bt-ink-2);font-size:11px;line-height:16px;font-style:italic}
.bt-dex-invite{display:flex;align-items:center;gap:10px;margin-top:14px;padding:10px;border-radius:12px;background:color-mix(in srgb,var(--bt-star) 10%,transparent)}
.bt-dex-invite>svg{flex:none;width:16px;height:16px;color:var(--bt-star)}
.bt-dex-invite p{flex:1;margin:0;font-size:11px;line-height:15px;color:var(--bt-ink-2)}
.bt-dex-invite b{color:var(--bt-ink);font-size:12px;font-weight:500}
.bt-dex-btn{height:28px;padding:0 12px;border:0;border-radius:999px;background:var(--bt-active);color:var(--bt-ink);font:inherit;font-size:11px;cursor:pointer;transition:background-color .12s ease}
.bt-dex-btn:hover{background:color-mix(in srgb,var(--bt-ink) 16%,transparent)}
.bt-dex-btn.primary{background:var(--bt-ink);color:var(--bt-main)}
.bt-dex-btn.primary:hover{background:var(--bt-ink-2)}
.bt-dex-btn.soft{background:var(--bt-hover)}
.bt-dex-mask{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.3);-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);animation:bt-dex-veil .18s ease-out}
@keyframes bt-dex-veil{from{opacity:0}}
.bt-dex-dialog{width:min(560px,100%);max-height:calc(100vh - 48px);overflow:auto;padding:22px 22px 18px;border:.5px solid var(--bt-line-2);border-radius:20px;background:var(--bt-main);box-shadow:0 28px 90px -30px rgba(0,0,0,.48);color:var(--bt-ink);outline:none;animation:bt-dex-pop .29s cubic-bezier(.22,1.15,.3,1)}
@keyframes bt-dex-pop{from{transform:translateY(10px) scale(.985);opacity:0}}
.bt-dex-dialog.done{width:min(400px,100%);text-align:center}
.bt-dex-dialog h2{margin:0;font-size:16px;line-height:22px;font-weight:600;letter-spacing:-.01em}
.bt-dex-lead{margin:6px 0 8px;color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-dex-warn{display:inline-flex;align-items:center;gap:5px;color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-branches{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin:12px 0 14px}
.bt-dex-branch{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-dex-branchhead{display:flex;align-items:center;gap:10px}
.bt-dex-branchid{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}
.bt-dex-branchid b{font-size:13px;line-height:17px;font-weight:500}
.bt-dex-branch ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px}
.bt-dex-branch li{color:var(--bt-ink-2);font-size:11px;line-height:15px}
.bt-dex-branch .bt-dex-btn{align-self:flex-start}
.bt-dex-dialogfoot{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
.bt-dex-done .bt-dex-face{display:inline-block;margin:4px auto 10px}
.bt-dex-done p{margin:6px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-dex-done .bt-dex-btn{margin-top:14px}
/* The page's own width decides: it loses the width of the open left column. */
@container bt-dex (max-width:960px){.bt-dex-stage{grid-template-columns:minmax(0,1fr) 336px}.bt-dex-hero{grid-template-columns:150px minmax(0,1fr)}.bt-dex-pedestal{height:166px}.bt-dex-pedestal::before{width:150px;height:150px}.bt-dex-pedestal::after{width:138px;height:138px}}
@container bt-dex (max-width:740px){.bt-dex-stage{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(220px,42%) minmax(0,1fr)}.bt-dex-specimen{border-top:1px solid var(--bt-line);padding-top:12px}.bt-dex-search{width:180px}}
@media (prefers-reduced-motion:reduce){.bt-dex-card,.bt-dex-sheet,.bt-dex-mask,.bt-dex-dialog,.bt-dex-evidence,.bt-dex-face[data-shiny]::after,.bt-dex-sub>*,.bt-dex-fig::before,.bt-dex-grade circle.ring{animation:none;transition:none}}
`
