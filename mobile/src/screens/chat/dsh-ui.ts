// A ```dsh-ui fence carries a small JSON card the desktop already draws. The phone
// renders the simple subset (text, callout, table, badge, progress, list) as RN
// views; anything else degrades to a one-line hint. This module only parses, so the
// rules can be tested without React Native.

export type DshUiTone = 'info' | 'success' | 'warning' | 'error'

export interface DshUiColumn { key: string; label: string }

export type DshUiItem =
  | { type: 'text'; content: string }
  | { type: 'callout'; content: string; tone: DshUiTone }
  | { type: 'table'; columns: DshUiColumn[]; rows: string[][] }
  | { type: 'badge'; label: string; tone: DshUiTone }
  | { type: 'progress'; label?: string; value: number; valueLabel?: string }
  | { type: 'list'; items: string[] }
  | { type: 'unsupported'; kind: string }

export interface DshUiDoc { title?: string; gap: number; items: DshUiItem[] }

const TONES: Record<string, DshUiTone> = {
  info: 'info', success: 'success', good: 'success', warning: 'warning', warn: 'warning', error: 'error', bad: 'error', danger: 'error',
}

const toneOf = (value: unknown): DshUiTone => TONES[String(value ?? '').toLowerCase()] ?? 'info'
const textOf = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

// The fence's info string: marked keeps everything after the backticks, so
// "dsh-ui" and "dsh-ui json" both name this renderer.
export function isDshUiLang(lang: string | undefined): boolean {
  return lang !== undefined && lang.trim().toLowerCase().split(/\s+/)[0] === 'dsh-ui'
}

function normalizeItem(raw: unknown): DshUiItem | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const item = raw as Record<string, unknown>
  const kind = typeof item.type === 'string' ? item.type : ''
  switch (kind) {
    case 'text': {
      const content = textOf(item.content ?? item.text)
      return content === '' ? undefined : { type: 'text', content }
    }
    case 'callout': {
      const content = textOf(item.content ?? item.text)
      return content === '' ? undefined : { type: 'callout', content, tone: toneOf(item.tone) }
    }
    case 'table': {
      // Columns are { key, label } on the desktop; a bare string is accepted too.
      const columns = listOf(item.columns).map((column, index) => {
        if (column !== null && typeof column === 'object') {
          const entry = column as Record<string, unknown>
          return { key: textOf(entry.key) || String(index), label: textOf(entry.label ?? entry.key) || String(index + 1) }
        }
        const label = textOf(column)
        return { key: label || String(index), label: label || String(index + 1) }
      })
      const rows = listOf(item.rows).map(row => listOf(row).map(cell => (typeof cell === 'number' ? String(cell) : textOf(cell))))
      if (columns.length === 0 || rows.length === 0) return undefined
      return { type: 'table', columns, rows }
    }
    case 'badge': {
      const label = textOf(item.label ?? item.content ?? item.text)
      return label === '' ? undefined : { type: 'badge', label, tone: toneOf(item.tone) }
    }
    case 'progress': {
      const raw = Number(item.value ?? item.percent)
      if (!Number.isFinite(raw)) return undefined
      const value = Math.max(0, Math.min(100, raw))
      const label = textOf(item.label)
      const valueLabel = textOf(item.valueLabel)
      return { type: 'progress', value, ...(label === '' ? {} : { label }), ...(valueLabel === '' ? {} : { valueLabel }) }
    }
    case 'list': {
      const entries = listOf(item.items)
        .map(entry => (entry !== null && typeof entry === 'object'
          ? textOf((entry as Record<string, unknown>).content ?? (entry as Record<string, unknown>).text ?? (entry as Record<string, unknown>).label)
          : textOf(entry)))
        .filter(entry => entry !== '')
      return entries.length === 0 ? undefined : { type: 'list', items: entries }
    }
    case '':
      return undefined
    default:
      // chart, mermaid, html and the rest stay recognisable but show a hint.
      return { type: 'unsupported', kind }
  }
}

export function parseDshUi(source: string): DshUiDoc | undefined {
  let root: unknown
  try {
    root = JSON.parse(source)
  } catch {
    return undefined
  }
  if (root === null || typeof root !== 'object' || Array.isArray(root)) return undefined
  const doc = root as Record<string, unknown>
  // A card is { items: [...] }; a single component is accepted as a one-item card.
  const rawItems = Array.isArray(doc.items) ? doc.items : typeof doc.type === 'string' ? [doc] : []
  const items = rawItems.map(normalizeItem).filter((item): item is DshUiItem => item !== undefined)
  if (items.length === 0) return undefined
  const title = textOf(doc.title)
  const gap = Number(doc.gap)
  return {
    ...(title === '' ? {} : { title }),
    gap: Number.isFinite(gap) ? Math.max(0, Math.min(48, gap)) : 12,
    items,
  }
}
