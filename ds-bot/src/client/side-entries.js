import { createElement as h } from 'react'
import { ClockIcon, GridIcon, PlugIcon } from './icons.js'
import { t } from './i18n.js'

// The column's fixed entries, in order. A module never adds a row here: it lives on 工作台,
// which is one of these entries. Dex joins this list in its own pull request.
export const SIDE_ENTRIES = [
  { id: 'workbench', label: 'Workbench', icon: GridIcon, open: actions => actions.selectPanel('workbench') },
  { id: 'schedules', label: 'Automation', icon: ClockIcon, open: actions => actions.selectPanel('schedules') },
  { id: 'plugins', label: 'Plugins', icon: PlugIcon, open: actions => actions.openPlugins() },
]

// A module page lights 工作台: its panel id starts with `module:`.
export function panelForEntry(panelId) {
  const id = String(panelId ?? '')
  return id.startsWith('module:') ? 'workbench' : id
}

export function sideEntries(activePanel, actions) {
  return SIDE_ENTRIES.map(entry => ({ ...entry, active: panelForEntry(activePanel) === entry.id, open: () => entry.open(actions) }))
}

function SideEntry({ rail, active, icon, label, onClick }) {
  return h('button', {
    type: 'button', className: rail ? 'bt-side-entry rail' : 'bt-side-entry', onClick,
    'aria-label': rail ? label : undefined, title: rail ? label : undefined, 'aria-current': active ? 'page' : undefined,
  }, h('span', { className: 'bt-side-entry-ic', 'aria-hidden': true }, h(icon)), rail ? null : h('span', { className: 'bt-side-entry-label' }, label))
}

export function SideEntries({ rail = false, activePanel, actions }) {
  return sideEntries(activePanel, actions).map(entry => h(SideEntry, {
    key: entry.id, rail, active: entry.active, icon: entry.icon, label: t(entry.label), onClick: entry.open,
  }))
}
