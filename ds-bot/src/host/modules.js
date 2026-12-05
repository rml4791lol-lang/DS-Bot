// The workbench's modules: what each one is and the one record the team keeps for it
// (on, bots). A module is a whole visual tool a person acts in while Bots work on it
// (docs/plans/2026-12-03-evolution-and-grades.md §11); it never adds a row to the column.
// The host serves no display text: the client owns the names and descriptions, keyed by id.
import { own } from './store.js'

// `plugin` names what provides the module's tool, or null while nothing does. Only the
// plugin's own sites view is real today; the other tools are not built.
export const MODULES = [
  { id: 'desk', plugin: null },
  { id: 'files', plugin: null },
  { id: 'notes', plugin: null },
  { id: 'sites', plugin: 'builtin:sites' },
  { id: 'video', plugin: null },
  { id: 'board', plugin: null },
  { id: 'circle', plugin: null },
  { id: 'home', plugin: null },
]

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })

// A saved record; absent or corrupt reads as off with no Bots.
const readRecord = (state, id) => {
  const value = own(state.modules, id)
  return {
    on: value?.on === true,
    bots: Array.isArray(value?.bots) ? [...new Set(value.bots.filter(botId => typeof botId === 'string' && botId !== ''))] : [],
  }
}

// A module's line is a fact from data the host already has, with no network request; the
// client turns it into words. Nothing to say is null.
const LINES = {
  'builtin:sites': async (rt) => {
    const directory = await rt.siteDirectoryView?.()
    const counts = directory?.counts ?? {}
    if ((counts.total ?? 0) === 0) return null
    return { kind: 'sites', online: counts.online ?? 0 }
  },
}

const crewOf = (rt, bots) => bots
  .map(id => rt.botOf(id))
  .filter(bot => bot !== undefined && bot.id !== undefined)
  .map(bot => ({ id: bot.id, name: bot.name, ...(bot.avatar === undefined ? {} : { avatar: bot.avatar }), ...(bot.color === undefined ? {} : { color: bot.color }) }))

export async function modulesView(rt) {
  const { state } = rt
  return Promise.all(MODULES.map(async module => {
    const record = readRecord(state, module.id)
    const line = module.plugin === null ? null : await LINES[module.plugin]?.(rt) ?? null
    return {
      id: module.id,
      plugin: module.plugin,
      // A module without a tool cannot be on, even if an older record says so.
      on: record.on === true && module.plugin !== null,
      bots: crewOf(rt, record.bots),
      line,
    }
  }))
}

export async function setModule(rt, body = {}) {
  const { state } = rt
  const id = body.id
  const declaration = MODULES.find(module => module.id === id)
  if (typeof id !== 'string' || declaration === undefined) throw invalid('No such module')
  if (body.on !== undefined) {
    if (typeof body.on !== 'boolean') throw invalid('A module is on or off')
    if (body.on === true && declaration.plugin === null) throw invalid('This module has no tool yet')
  }
  let bots
  if (body.bots !== undefined) {
    if (!Array.isArray(body.bots)) throw invalid('The Bots of a module are a list')
    bots = []
    for (const botId of body.bots) {
      if (typeof botId !== 'string' || rt.botOf(botId) === undefined) throw invalid('No such Bot')
      if (!bots.includes(botId)) bots.push(botId)
    }
  }
  const current = readRecord(state, id)
  if (state.modules === null || typeof state.modules !== 'object' || Array.isArray(state.modules)) state.modules = {}
  state.modules[id] = { on: body.on ?? current.on, bots: bots ?? current.bots }
  await rt.save()
  return modulesView(rt)
}

export function install(rt) {
  Object.assign(rt, {
    modulesEndpoint: (endpoint, body) => endpoint === 'module-set' ? setModule(rt, body ?? {}) : modulesView(rt),
  })
}
