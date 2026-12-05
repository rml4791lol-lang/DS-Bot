// The workbench: every module as one live card, and each module's page. A module is a
// whole visual tool a person acts in while Bots work on it (docs/plans/2026-12-03-
// evolution-and-grades.md §11); the column never grows with them, so they are all here,
// on the page behind one fixed entry. The cards and the page are the prototype's
// (docs/design/desktop-prototype/src/workbench.js).
import { createElement as h, Fragment, useEffect, useState } from 'react'
import { ChevronRightIcon } from './icons.js'
import { BotAvatar } from './mark.js'
import { t } from './i18n.js'
import { SitesView } from './sites-page.js'

// Which modules have a tool, and so get a page of their own. The host declares the same
// set as its providers; a module without one has no page to register.
export const MODULE_PAGE_IDS = ['sites']

// The display text of each module, keyed by the host's id. The host serves only the
// declaration (id, plugin) and the saved record; the words are the client's, English
// source with the other languages in the string tables.
export const MODULE_TEXT = {
  desk: {
    name: 'Publishing desk',
    what: 'Scheduling, accounts and data across platforms',
  },
  files: {
    name: 'File library',
    what: 'One fixed place for every file',
  },
  notes: {
    name: 'Knowledge base',
    what: 'References, experience and your rules',
  },
  sites: {
    name: 'Sites',
    what: 'The sites you publish, and who reads them',
    parts: [
      'One card per site: online, visits and certificate',
      'Who is reading, and from where',
      'Publish a new site, or take one down',
    ],
  },
  video: {
    name: 'Video desk',
    what: 'Timeline, rough cut and voice-over',
    parts: [
      'Timeline: clips, subtitles and voice-over',
      'Rough cut beside the final cut',
      'A record of every version',
    ],
  },
  board: {
    name: 'Board',
    what: 'Storyboards and sketches',
    parts: [
      'One canvas with storyboards and sketches',
      'Where the artist changed something, with a record',
      'Drag it straight into the video desk',
    ],
  },
  circle: {
    name: 'Circle',
    what: 'What the Bots post, and their lives',
    parts: [
      'What the Bots post, and their lives',
      'Who is busy, who is resting',
      'You can like a post',
    ],
  },
  home: {
    name: 'Home',
    what: 'Air conditioning, lights and the robot vacuum',
    parts: [
      'Devices at home: air conditioning, lights and robot vacuum',
      'One rule, set in one sentence',
      'A record of what it did',
    ],
  },
}

const textOf = id => MODULE_TEXT[id] ?? { name: id, what: '' }

// A module's line: its provider's fact, in the current language, or nothing to say.
const lineOf = (module) => {
  if (module.plugin === null) return t('No tool yet')
  if (!module.on) return t('Not on yet')
  if (module.line?.kind === 'sites' && Number.isFinite(module.line.online)) {
    return module.line.online === 1 ? t('1 site online') : t('{n} sites online', { n: module.line.online })
  }
  return null
}

// A week of posts, by column: green went out, amber waits for the person, muted is queued.
const WEEK = [
  ['', '', 'pub', '', 'pub', 'rev', ''],
  ['', '', '', '', 'rev', '', ''],
  ['', '', '', '', '', 'sch', ''],
  ['', '', '', '', '', '', 'sch'],
  ['', '', '', '', '', '', ''],
]

function MiniDesk() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-desk', 'aria-hidden': true },
    WEEK[0].map((_, col) => h('div', { key: col, className: `col${col === 4 ? ' today' : ''}` },
      WEEK.map((row, line) => h('i', { key: line, className: `cell${row[col] ? ` ${row[col]}` : ''}` })))))
}

// Folders nested three deep, and one file that is not where it should be, with its count.
const FOLDERS = [[0, 'w1'], [1, 'w2'], [1, 'w3'], [2, 'w4']]

function MiniFiles() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-files', 'aria-hidden': true },
    h('div', { className: 'tree' }, FOLDERS.map(([depth, width], index) => h('span', { key: index, className: `row d${depth}` },
      h('i', { className: 'folder' }), h('i', { className: `bar ${width}` })))),
    h('div', { className: 'stray' }, h('i', { className: 'dot' }), h('i', { className: 'bar' }), h('i', { className: 'count' })))
}

// Five notes: the dot says what kind, the fill says one is new. Three kinds, three colours.
const NOTES = [['rules', 'w3'], ['experience', 'w2', true], ['references', 'w4'], ['rules', 'w1', true], ['experience', 'w2']]

function MiniNotes() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-notes', 'aria-hidden': true },
    NOTES.map(([kind, width, fresh], index) => h('span', { key: index, className: `row${fresh ? ' new' : ''}` },
      h('i', { className: `kind ${kind}` }), h('i', { className: `bar ${width}` }))))
}

// Two published sites, each a window with a top bar and two blocks; green means online.
function MiniSites() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-sites', 'aria-hidden': true },
    [0, 1].map(index => h('div', { key: index, className: 'frame' },
      h('div', { className: 'top' }, h('i', { className: 'live' }), h('i', { className: 'url' })),
      h('div', { className: 'blocks' }, h('span', null), h('span', null)))))
}

// The timeline: three tracks, and clips on each. It is off, so the colours stay muted.
const TRACKS = [[34, 26], [22, 18, 30], [46]]

function MiniVideo() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-video', 'aria-hidden': true },
    TRACKS.map((clips, index) => h('div', { key: index, className: `track t${index}` },
      clips.map((width, at) => h('i', { key: at, className: 'clip', style: { width: `${width}%` } })))))
}

// A canvas with two rows of three storyboard frames.
function MiniBoard() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-board', 'aria-hidden': true },
    h('div', { className: 'canvas' }, [0, 1, 2, 3, 4, 5].map(index => h('div', { key: index, className: 'frame' }, h('i', { className: 'horizon' })))))
}

// The feed: two posts, each an avatar and two lines.
function MiniCircle() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-circle', 'aria-hidden': true },
    [0, 1].map(index => h('div', { key: index, className: 'post' },
      h('i', { className: `avatar a${index}` }),
      h('div', { className: 'lines' }, h('i', { className: 'l1' }), h('i', { className: 'l2' })))))
}

// Three devices at home, one of them awake.
function MiniHome() {
  return h('div', { className: 'bt-wb-mini bt-wb-mini-home', 'aria-hidden': true },
    [0, 1, 2].map(index => h('div', { key: index, className: 'device' },
      h('i', { className: `glyph g${index}` }),
      h('i', { className: `state${index === 0 ? ' on' : ''}` }))))
}

const MINI = { desk: MiniDesk, files: MiniFiles, notes: MiniNotes, sites: MiniSites, video: MiniVideo, board: MiniBoard, circle: MiniCircle, home: MiniHome }

// A card is one action: an openable module opens; one with no tool has no action at all.
function ModuleCard({ module, onOpen, onToggle }) {
  const Mini = MINI[module.id]
  const text = textOf(module.id)
  const line = lineOf(module)
  const openable = MODULE_PAGE_IDS.includes(module.id)
  const body = [
    h('div', { key: 'shot', className: 'bt-wb-shot' }, Mini ? h(Mini) : null),
    h('h2', { key: 'name' }, t(text.name)),
    h('p', { key: 'what', className: 'bt-wb-what' }, t(text.what)),
    line === null ? null : h('p', { key: 'line', className: 'bt-wb-line' }, h('span', null, line)),
  ]
  return h('article', { className: 'bt-wb-card', 'data-on': module.on ? '' : undefined },
    module.on && openable
      ? h('button', { type: 'button', className: 'bt-wb-open', onClick: () => onOpen(module), 'aria-label': t('Open {name}', { name: t(text.name) }) }, body)
      : h('div', { className: 'bt-wb-open' }, body),
    h('div', { className: 'bt-wb-foot' },
      h('div', { className: 'bt-wb-crew' }, module.bots.length === 0
        ? h('span', { className: 'bt-wb-none' }, t('No Bot yet'))
        : [module.bots.slice(0, 3).map(bot => h(BotAvatar, { key: bot.id, bot, size: 20, badge: false, live: false })), h('span', { key: 'names' }, module.bots.map(bot => bot.name).join('、'))]),
      module.on
        ? openable ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm bt-wb-go', onClick: () => onOpen(module) }, t('Open'), h(ChevronRightIcon)) : null
        : module.plugin === null
          ? null
          : h('button', { type: 'button', className: 'bt-send bt-soft-sm', onClick: () => onToggle(module, true) }, t('Turn on'))))
}

export function WorkbenchView({ modules, onOpen, onToggle }) {
  const on = modules.filter(module => module.on)
  const off = modules.filter(module => !module.on && module.plugin !== null)
  const rest = modules.filter(module => module.plugin === null)
  return h('div', { className: 'bt-wb' },
    h('header', { className: 'bt-page-head' },
      h('h1', null, t('Workbench')),
      h('span', { className: 'bt-page-sum' }, rest.length === 0
        ? t('{on} on · {off} can be turned on', { on: on.length, off: off.length })
        : t('{on} on · {off} can be turned on · {rest} not available yet', { on: on.length, off: off.length, rest: rest.length }))),
    h('div', { className: 'bt-wb-grid' }, modules.map(module => h(ModuleCard, { key: module.id, module, onOpen, onToggle }))))
}

// A module's page has three parts (§11.3): the tool itself, what the Bots did on it, and
// the one settings record the person and the Bots share. Neither of the last two has a
// real source yet, so both say so; "Set one" opens the first Bot's chat.
export function ModulePage({ module, tool = null, onBack, onTell }) {
  const text = textOf(module.id)
  const parts = text.parts ?? []
  return h('div', { className: 'bt-mod' },
    h('nav', { className: 'bt-crumb', 'aria-label': t('Where this page is') },
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: onBack }, t('Workbench')), h('span', { 'aria-hidden': true }, '›'), h('span', { 'aria-current': 'page' }, t(text.name))),
    h('header', { className: 'bt-mod-head' },
      h('h1', null, t(text.name)), h('p', { className: 'bt-mod-what' }, t(text.what)),
      h('div', { className: 'bt-mod-crew' }, module.bots.map(bot => h('span', { key: bot.id, className: 'bt-mod-who' }, h(BotAvatar, { bot, size: 20, badge: false, live: module.on }), bot.name)))),
    h('div', { className: 'bt-mod-body' },
      h('section', { className: `bt-mod-tool${tool ? ' has-tool' : ''}` }, tool ?? h(Fragment, null,
        h('h2', null, t('The tool')),
        h('p', { className: 'bt-mod-lead' }, t('The tool is still being built.')),
        parts.length === 0 ? null : h(Fragment, null,
          h('p', { className: 'bt-mod-whats' }, t('It will have:')),
          h('ul', { className: 'bt-mod-parts' }, parts.map(part => h('li', { key: part }, t(part))))))),
      h('aside', { className: 'bt-mod-side' },
        h('section', null, h('h2', null, t('What the Bots did')),
          h('p', { className: 'bt-mod-note' }, t('Nothing yet.'))),
        h('section', null,
          h('h2', null, t('Settings · one record'), module.bots.length === 0
            ? null
            : h('button', { type: 'button', className: 'bt-mod-more', onClick: () => onTell(module.bots[0].id) }, t('Set one'))),
          h('p', { className: 'bt-mod-note' }, t('Nothing yet.'))))))
}

const EMPTY_SITE_DIRECTORY = { version: 1, groups: [], sites: [], counts: { total: 0, online: 0, local: 0, attention: 0, groups: 0, archived: 0 } }

// The module list both pages read once on opening; a write answers the whole list again.
function useModules(actions, ready) {
  const [modules, setModules] = useState(null)
  useEffect(() => {
    if (ready === false) return undefined
    let live = true
    Promise.resolve(actions.modules()).then(
      value => { if (live) setModules(value) },
      error => { if (live) actions.reportError?.(error) },
    )
    return () => { live = false }
  }, [ready, actions])
  return [modules, setModules]
}

// The workbench page as a page of the main area, opened from the column's fixed entry.
export function WorkbenchPanel({ useRoster, actions }) {
  const readRoster = useRoster ?? (() => null)
  const roster = readRoster(value => value)
  const [modules, setModules] = useModules(actions, roster?.ready)
  const onToggle = async (module, on) => {
    try {
      const next = await actions.setModule(module.id, { on })
      if (next !== undefined) setModules(next)
    } catch (error) {
      actions.reportError?.(error)
    }
  }
  if (modules === null) return null
  return h(WorkbenchView, {
    modules,
    onOpen: module => { if (MODULE_PAGE_IDS.includes(module.id)) actions.selectPanel(`module:${module.id}`) },
    onToggle,
  })
}

// One module's page as a page of the main area. Its tool is the plugin's own view; the
// sites page is the real SitesView, unchanged.
export function ModulePanel({ moduleId, useRoster, actions }) {
  const readRoster = useRoster ?? (() => null)
  const roster = readRoster(value => value)
  const [modules] = useModules(actions, roster?.ready)
  const [sites, setSites] = useState(null)
  const [siteBusy, setSiteBusy] = useState(false)
  const [siteFailed, setSiteFailed] = useState(false)
  const module = modules?.find(item => item.id === moduleId)
  const wantsSites = module?.id === 'sites' && module.on && typeof actions.sites === 'function'
  useEffect(() => {
    if (!wantsSites) return undefined
    let live = true
    setSiteBusy(true)
    Promise.resolve(actions.sites()).then(
      value => { if (live) { setSites(value); setSiteFailed(false) } },
      () => { if (live) setSiteFailed(true) },
    ).finally(() => { if (live) setSiteBusy(false) })
    return () => { live = false }
  }, [wantsSites, actions])
  if (module === undefined) return null
  const tool = module.id === 'sites'
    ? h(SitesView, { data: sites ?? EMPTY_SITE_DIRECTORY, loading: siteBusy, failed: siteFailed, busy: siteBusy, actions, paths: [], onData: value => setSites(value) })
    : null
  return h(ModulePage, {
    module,
    tool,
    onBack: () => actions.selectPanel('workbench'),
    onTell: id => { if (typeof id === 'string') actions.openSession(id) },
  })
}

// A component for a module page's key, bound to its module.
export function modulePage(moduleId) {
  return props => h(ModulePanel, { ...props, moduleId })
}

export const WORKBENCH_CSS = `
.bt-wb{flex:1;min-height:0;overflow-y:auto;padding:22px 46px 28px 26px;scrollbar-width:thin}
.bt-page-head{display:flex;align-items:baseline;gap:12px;min-height:34px}
.bt-page-head h1{margin:0;font-size:20px;line-height:26px;font-weight:600;letter-spacing:-.01em}
.bt-page-sum{color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-wb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(286px,1fr));gap:14px;margin-top:14px}
.bt-wb-card{display:flex;flex-direction:column;min-width:0;padding:12px 14px 10px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);transition:background-color .12s ease}
.bt-wb-card:hover{background:var(--bt-hover)}
.bt-wb-card[data-on]{opacity:.72}
.bt-wb-card[data-on]:hover{opacity:1}
.bt-wb-open{flex:1;display:flex;flex-direction:column;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.bt-wb-open:not(button){cursor:default}
.bt-wb-shot{box-sizing:border-box;height:96px;margin:-2px -2px 10px;padding:10px 12px;border-radius:10px;background:var(--bt-main);overflow:hidden}
.bt-wb-mini{height:100%;min-width:0}
.bt-wb-mini-desk{display:flex;justify-content:center;gap:4px}
.bt-wb-mini-desk .col{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:3px;padding:3px 2px;border-radius:6px}
.bt-wb-mini-desk .col.today{background:var(--bt-active)}
.bt-wb-mini-desk .cell{display:block;height:10px;border-radius:4px;background:var(--bt-hover)}
.bt-wb-mini-desk .cell.pub{background:var(--bt-green)}
.bt-wb-mini-desk .cell.rev{background:var(--bt-warn)}
.bt-wb-mini-desk .cell.sch{background:var(--bt-ink-3)}
.bt-wb-mini-files{display:flex;flex-direction:column;justify-content:center;gap:3px}
.bt-wb-mini-files .row{display:flex;align-items:center;gap:6px;height:10px}
.bt-wb-mini-files .d1{padding-left:14px}
.bt-wb-mini-files .d2{padding-left:28px}
.bt-wb-mini-files .folder{position:relative;flex:none;width:12px;height:8px;margin-top:1px;border-radius:0 4px 4px 4px;background:var(--bt-ink-3)}
.bt-wb-mini-files .folder::before{content:"";position:absolute;left:0;top:-2px;width:5px;height:3px;border-radius:4px 4px 0 0;background:inherit}
.bt-wb-mini-files .bar{height:6px;border-radius:4px;background:var(--bt-active)}
.bt-wb-mini-files .w1{width:42%}.bt-wb-mini-files .w2{width:30%}.bt-wb-mini-files .w3{width:36%}.bt-wb-mini-files .w4{width:24%}
.bt-wb-mini-files .stray{display:flex;align-items:center;gap:6px;box-sizing:border-box;height:16px;margin-top:4px;padding:0 7px;border-radius:6px;background:var(--bt-hover)}
.bt-wb-mini-files .stray .dot{flex:none;width:5px;height:5px;border-radius:50%;background:var(--bt-warn)}
.bt-wb-mini-files .stray .bar{width:34%}
.bt-wb-mini-files .stray .count{flex:none;width:14px;height:6px;margin-left:auto;border-radius:999px;background:var(--bt-warn)}
.bt-wb-mini-notes{display:flex;flex-direction:column;justify-content:center;gap:4px}
.bt-wb-mini-notes .row{display:flex;align-items:center;gap:6px;box-sizing:border-box;height:10px;padding:0 5px;border-radius:4px}
.bt-wb-mini-notes .row.new{background:var(--bt-active)}
.bt-wb-mini-notes .kind{flex:none;width:6px;height:6px;border-radius:50%}
.bt-wb-mini-notes .rules{background:var(--bt-accent)}
.bt-wb-mini-notes .experience{background:var(--bt-green)}
.bt-wb-mini-notes .references{background:var(--bt-ink-3)}
.bt-wb-mini-notes .bar{height:6px;border-radius:4px;background:var(--bt-ink-3)}
.bt-wb-mini-notes .w1{width:32%}.bt-wb-mini-notes .w2{width:48%}.bt-wb-mini-notes .w3{width:58%}.bt-wb-mini-notes .w4{width:38%}
.bt-wb-mini-sites{display:flex;flex-direction:column;justify-content:center;gap:8px}
.bt-wb-mini-sites .frame{flex:none;box-sizing:border-box;height:34px;display:flex;flex-direction:column;gap:5px;padding:5px 7px;border-radius:6px;background:var(--bt-hover)}
.bt-wb-mini-sites .top{display:flex;align-items:center;gap:4px}
.bt-wb-mini-sites .live{flex:none;width:5px;height:5px;border-radius:50%;background:var(--bt-green)}
.bt-wb-mini-sites .url{width:36%;height:4px;border-radius:4px;background:var(--bt-ink-3)}
.bt-wb-mini-sites .blocks{flex:1;display:grid;grid-template-columns:1.4fr 1fr;gap:5px}
.bt-wb-mini-sites .blocks span{border-radius:4px;background:var(--bt-active)}
.bt-wb-mini-video{display:flex;flex-direction:column;justify-content:center;gap:8px}
.bt-wb-mini-video .track{flex:none;height:12px;display:flex;gap:3px;border-radius:4px;background:var(--bt-hover)}
.bt-wb-mini-video .clip{flex:none;height:100%;border-radius:4px;background:var(--bt-ink-3)}
.bt-wb-mini-video .t0 .clip{background:var(--bt-accent)}
.bt-wb-mini-board{display:flex}
.bt-wb-mini-board .canvas{flex:1;display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(2,1fr);gap:6px;padding:7px;border-radius:8px;background:var(--bt-tag-bg)}
.bt-wb-mini-board .frame{position:relative;border-radius:4px;background:var(--bt-hover)}
.bt-wb-mini-board .frame::after{content:"";position:absolute;right:7px;top:7px;width:5px;height:5px;border-radius:50%;background:var(--bt-ink-3)}
.bt-wb-mini-board .horizon{position:absolute;left:7px;bottom:7px;width:56%;height:3px;border-radius:4px;background:var(--bt-ink-3)}
.bt-wb-mini-circle{display:flex;flex-direction:column;justify-content:center;gap:8px}
.bt-wb-mini-circle .post{flex:none;box-sizing:border-box;height:32px;display:flex;align-items:center;gap:8px;padding:0 8px;border-radius:6px;background:var(--bt-hover)}
.bt-wb-mini-circle .avatar{flex:none;width:20px;height:20px;border-radius:50%;background:var(--bt-ink-3)}
.bt-wb-mini-circle .a0{background:var(--bt-accent)}
.bt-wb-mini-circle .lines{flex:1;display:flex;flex-direction:column;gap:4px}
.bt-wb-mini-circle .l1{width:58%;height:5px;border-radius:4px;background:var(--bt-ink-3)}
.bt-wb-mini-circle .l2{width:36%;height:4px;border-radius:4px;background:var(--bt-active)}
.bt-wb-mini-home{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.bt-wb-mini-home .device{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;border-radius:8px;background:var(--bt-hover)}
.bt-wb-mini-home .glyph{background:var(--bt-ink-3)}
.bt-wb-mini-home .g0{width:14px;height:14px;border-radius:50%}
.bt-wb-mini-home .g1{width:10px;height:15px;border-radius:6px}
.bt-wb-mini-home .g2{width:18px;height:11px;border-radius:6px}
.bt-wb-mini-home .state{width:22px;height:4px;border-radius:4px;background:var(--bt-active)}
.bt-wb-mini-home .state.on{background:var(--bt-green)}
.bt-wb-card h2{margin:0;font-size:15px;line-height:20px;font-weight:500}
.bt-wb-what{margin:1px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-wb-line{display:flex;align-items:center;gap:6px;margin:4px 0 0;color:var(--bt-ink);font-size:12px;line-height:16px}
.bt-wb-line span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-wb-foot{display:flex;align-items:center;gap:8px;box-sizing:border-box;min-height:32px;margin-top:8px;padding-top:8px;border-top:1px solid var(--bt-line)}
.bt-wb-crew{flex:1;min-width:0;display:flex;align-items:center;gap:4px;color:var(--bt-ink-2);font-size:12px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-wb-none{color:var(--bt-ink-3)}
.bt-wb-go{flex:none;display:inline-flex;align-items:center;gap:2px;padding:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:13px;line-height:18px;font-weight:500;cursor:pointer}
.bt-wb-go svg{flex:none}
.bt-wb-foot .bt-send{flex:none}
.bt-crumb{display:flex;align-items:center;gap:6px;min-height:22px;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-crumb button{padding:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;cursor:pointer}
.bt-crumb button:hover{color:var(--bt-ink-2)}
.bt-crumb [aria-current]{color:var(--bt-ink);font-weight:500}
.bt-mod{flex:1;min-height:0;display:flex;flex-direction:column;padding:18px 46px 0 26px}
.bt-mod-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;min-height:34px;margin-top:4px}
.bt-mod-head h1{margin:0;font-size:20px;line-height:26px;font-weight:600;letter-spacing:-.01em}
.bt-mod-what{margin:0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-mod-crew{display:flex;gap:10px;margin-left:auto}
.bt-mod-who{display:inline-flex;align-items:center;gap:4px;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-mod-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:24px;padding-top:12px}
.bt-mod-tool{min-width:0;align-self:start;width:100%;padding:16px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-mod-tool:not(.has-tool){box-sizing:border-box;align-self:stretch;max-width:560px;display:flex;flex-direction:column;justify-content:center;padding:22px 24px}
.bt-mod-tool.has-tool{align-self:stretch;padding:0;background:transparent;box-shadow:none}
.bt-mod-tool h2,.bt-mod-side h2{display:flex;align-items:center;gap:8px;margin:0 0 6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-mod-tool h2 .bt-send{margin-left:auto}
.bt-mod-lead{margin:0;color:var(--bt-ink);font-size:14px;line-height:22px}
.bt-mod-whats{margin:14px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-mod-parts{margin:4px 0 0;padding:0;list-style:none;color:var(--bt-ink);font-size:13px;line-height:22px}
.bt-mod-parts li::before{content:"·";margin-right:8px;color:var(--bt-ink-3)}
.bt-mod-note{margin:0;color:var(--bt-ink-2);font-size:13px;line-height:19px}
.bt-mod-side{min-width:0;padding-top:4px}
.bt-mod-side section{padding-bottom:14px;margin-bottom:12px;border-bottom:1px solid var(--bt-line)}
.bt-mod-more{margin-left:auto;padding:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:12px;cursor:pointer}
.bt-mod-more:hover{text-decoration:underline}
@media (prefers-reduced-motion:reduce){.bt-wb-card{transition:none}}
`
