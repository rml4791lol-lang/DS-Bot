// Saved workflow definitions on disk: `<Anbot home>/workflows/<id>.wf.js`.
// Each file opens with a block comment holding plain JSON metadata (`name`, `description`,
// optional `whenToUse`, `phases`, `args`), followed by the workflow script itself so both
// users and Bots can open and edit it directly as JavaScript.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { replaceFile } from './files.js'

export const WORKFLOW_EXT = '.wf.js'
const HEADER = /^\/\*\s*anbot-workflow\r?\n([\s\S]*?)\r?\n\*\/\r?\n?/
const ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u
const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i
const SCRIPT_MAX = 200_000

const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

// A device name Windows reserves is no file name, extension or not.
export const validDefinitionId = id => typeof id === 'string' && ID_RE.test(id) && !WIN_RESERVED.test(id)

export function slugOf(name) {
  const raw = String(name ?? '').trim().toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  if (!raw || !ID_RE.test(raw)) return undefined
  return WIN_RESERVED.test(raw) ? `${raw}-wf` : raw
}

export function definitionPath(dir, id) {
  if (!validDefinitionId(id)) {
    throw Object.assign(new Error('Invalid workflow name'), { code: 'bot/invalid' })
  }
  const root = resolve(dir)
  const target = resolve(root, `${id}${WORKFLOW_EXT}`)
  if (!target.startsWith(`${root}${sep}`)) {
    throw Object.assign(new Error('Invalid workflow name'), { code: 'bot/invalid' })
  }
  return target
}

function cleanPhases(phases) {
  if (!Array.isArray(phases)) return []
  const out = []
  for (const phase of phases) {
    const title = typeof phase === 'string' ? text(phase) : text(phase?.title)
    if (title === undefined) continue
    const detail = typeof phase === 'object' ? text(phase?.detail) : undefined
    const provider = typeof phase === 'object' ? text(phase?.provider) : undefined
    const model = typeof phase === 'object' ? text(phase?.model) : undefined
    out.push({
      title,
      ...(detail === undefined ? {} : { detail }),
      ...(provider === undefined ? {} : { provider }),
      ...(model === undefined ? {} : { model }),
    })
  }
  return out
}

export function formatDefinition({ name, description, whenToUse, phases, args, script }) {
  const meta = {
    name: text(name) ?? 'workflow',
    ...(text(description) === undefined ? {} : { description: text(description) }),
    ...(text(whenToUse) === undefined ? {} : { whenToUse: text(whenToUse) }),
    ...(cleanPhases(phases).length > 0 ? { phases: cleanPhases(phases) } : {}),
    ...(plainObject(args) ? { args } : {}),
  }
  // Escape any `*/` inside JSON strings so the header block comment can never break early.
  const json = JSON.stringify(meta, null, 2).replaceAll('*/', '*\\/')
  const body = String(script ?? '').replace(/\r\n/g, '\n')
  return `/* anbot-workflow\n${json}\n*/\n${body.endsWith('\n') ? body : `${body}\n`}`
}

export function parseDefinition(raw, fallbackId) {
  const source = String(raw ?? '')
  const match = source.match(HEADER)
  let meta = {}
  let script = source
  if (match !== null) {
    try {
      const parsed = JSON.parse(match[1])
      if (plainObject(parsed)) {
        meta = parsed
        script = source.slice(match[0].length)
      }
    } catch { /* fall back to raw script when header JSON was hand-edited badly */ }
  }
  return {
    id: fallbackId,
    name: text(meta.name) ?? fallbackId,
    description: text(meta.description) ?? '',
    ...(text(meta.whenToUse) === undefined ? {} : { whenToUse: text(meta.whenToUse) }),
    phases: cleanPhases(meta.phases),
    ...(plainObject(meta.args) ? { args: meta.args } : {}),
    script: script.trimEnd(),
  }
}

const summaryOf = (def, updatedAt) => ({
  id: def.id,
  name: def.name,
  description: def.description,
  ...(def.whenToUse === undefined ? {} : { whenToUse: def.whenToUse }),
  phases: def.phases,
  hasArgs: def.args !== undefined,
  updatedAt,
})

export function readDefinition(dir, id) {
  if (typeof dir !== 'string' || !validDefinitionId(id)) return null
  const file = definitionPath(dir, id)
  let raw
  let updatedAt = 0
  try {
    raw = readFileSync(file, 'utf8')
    updatedAt = Math.round(statSync(file).mtimeMs)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  return { ...parseDefinition(raw, id), updatedAt }
}

export function listDefinitions(dir) {
  if (typeof dir !== 'string') return []
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const out = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(WORKFLOW_EXT)) continue
    const id = entry.name.slice(0, -WORKFLOW_EXT.length)
    if (!validDefinitionId(id)) continue
    try {
      const def = readDefinition(dir, id)
      if (def !== null) out.push(summaryOf(def, def.updatedAt))
    } catch { /* skip unreadable file rather than failing the whole list */ }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
}

// Definitions a project folder carries in `<folder>/.anbot/workflows/`. A folder the
// user has not approved is not read at all: its files are configuration the team has
// not agreed to load.
export function listProjectDefinitions(folder, { trusted = false } = {}) {
  if (trusted !== true || typeof folder !== 'string' || folder.trim() === '') return []
  return listDefinitions(join(folder, '.anbot', 'workflows')).map(def => ({ ...def, source: 'project' }))
}

export async function saveDefinition(dir, input, { overwrite = false } = {}) {
  if (typeof dir !== 'string') {
    throw Object.assign(new Error('Workflow storage is unavailable'), { code: 'bot/unavailable' })
  }
  const name = text(input?.name)
  // A name becomes an id; an id handed in has to be a good one.
  const id = input?.id === undefined ? slugOf(name) : validDefinitionId(input.id) ? input.id : undefined
  if (id === undefined) {
    throw Object.assign(new Error(input?.id === undefined ? 'Give the workflow a name' : 'Invalid workflow name'), { code: 'bot/invalid' })
  }
  const script = typeof input?.script === 'string' && input.script.trim() !== '' ? input.script : undefined
  if (script === undefined) {
    throw Object.assign(new Error('The script is no longer available'), { code: 'bot/invalid' })
  }
  if (script.length > SCRIPT_MAX) {
    throw Object.assign(new Error('The workflow script is too large to save'), { code: 'bot/invalid' })
  }
  const target = definitionPath(dir, id)
  const existing = readDefinition(dir, id)
  if (existing !== null && overwrite !== true) {
    return { saved: false, exists: true, id, existing: summaryOf(existing, existing.updatedAt) }
  }
  mkdirSync(dir, { recursive: true })
  const content = formatDefinition({
    name: name ?? id,
    description: input.description,
    whenToUse: input.whenToUse,
    phases: input.phases,
    args: input.args,
    script,
  })
  // Two saves in one millisecond get two files, and replacing over an existing file is
  // retried where Windows keeps a just-closed file busy for a moment (files.js).
  const tmp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    writeFileSync(tmp, content, 'utf8')
    await replaceFile(tmp, target)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw error
  }
  const saved = readDefinition(dir, id)
  return { saved: true, definition: summaryOf(saved, saved.updatedAt) }
}

export function removeDefinition(dir, id) {
  if (typeof dir !== 'string') {
    throw Object.assign(new Error('Workflow storage is unavailable'), { code: 'bot/unavailable' })
  }
  const target = definitionPath(dir, id)
  try {
    unlinkSync(target)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw Object.assign(new Error('Saved workflow not found'), { code: 'bot/not-found' })
    }
    throw error
  }
  return { removed: true, id }
}
