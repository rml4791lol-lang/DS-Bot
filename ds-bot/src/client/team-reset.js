import { createElement as h, useState } from 'react'
import { t } from './i18n.js'

// The same thresholds as the connector card's sizes, so a backup reads in familiar units.
const humanSize = (bytes) => {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB`
    : `${bytes} B`
}

// The folder the host will make: `<data folder>-backup-<timestamp>`, beside the data folder.
const backupTarget = (dataPath) => {
  if (typeof dataPath !== 'string' || dataPath === '') return ''
  return `${dataPath}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`
}

const Line = ({ label, hint = null, path = false }) => h('div', { className: 'bt-set-row bt-reset-line' },
  h('span', { className: 'bt-set-copy' },
    h('span', null, label),
    hint === null ? null : h('span', { className: `bt-set-hint${path ? ' bt-reset-path' : ''}` }, hint)))

const Actions = ({ children }) => h('div', { className: 'bt-set-row bt-reset-actions' }, children)

// The result of a reset whose Settings page the shell closed with the deleted Session.
// The next Team reset card opens on it once, then later cards ask for confirmation again.
let pendingResult = null
export function noteResetResult(result) {
  pendingResult = typeof result === 'object' && result !== null ? result : null
}

// The Team page's foot: one secondary button, and a confirmation card made from the
// settings card and row primitives. Confirm runs the host's reset; Cancel closes without
// a request. After a reset the same card shows where the backup went and what it removed.
export function TeamReset({ roster, actions, Section }) {
  const [initial] = useState(() => {
    const result = pendingResult
    pendingResult = null
    return result
  })
  const [open, setOpen] = useState(initial !== null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(initial)
  const dataPath = typeof roster.dataPath === 'string' ? roster.dataPath : ''
  const readOnly = typeof roster.readOnly === 'string' && roster.readOnly !== ''
  const preview = backupTarget(dataPath)

  const close = () => {
    setOpen(false)
    setDone(null)
    setError('')
  }
  const restart = async () => {
    if (busy || readOnly || typeof actions.resetTeam !== 'function') return
    setBusy(true)
    setError('')
    try {
      const result = await actions.resetTeam()
      setDone(result ?? null)
    } catch (failure) {
      setError(failure?.message ?? String(failure))
    } finally {
      setBusy(false)
    }
  }

  const card = done === null
    ? [
        h(Line, { key: 'where', label: t('Back up to'), hint: preview || t('The data folder is not known yet.'), path: true }),
        h(Line, { key: 'what', label: t('Deletes every Bot, group chat, goal and work ticket, and their sessions. Leaves one fresh Anbot.') }),
        error === '' ? null : h('div', { key: 'error', className: 'bt-error bt-reset-error', role: 'alert' }, error),
        h(Actions, { key: 'actions' },
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: close }, t('Cancel')),
          h('button', {
            type: 'button', className: 'bt-soft bt-soft-sm bt-danger',
            disabled: busy || readOnly || typeof actions.resetTeam !== 'function',
            onClick: () => { void restart() },
          }, busy ? t('Restarting…') : t('Restart'))),
      ]
    : [
        h(Line, { key: 'where', label: t('Backed up to'), hint: done.backup, path: true }),
        h(Line, { key: 'size', label: t('{files} files · {size}', { files: done.files, size: humanSize(done.bytes) }) }),
        h(Line, {
          key: 'deleted',
          label: t('Deleted {bots} Bots, {groups} group chats, {goals} goals, {works} work tickets.', {
            bots: done.deleted?.bots ?? 0,
            groups: done.deleted?.groups ?? 0,
            goals: done.deleted?.goals ?? 0,
            works: done.deleted?.works ?? 0,
          }),
        }),
        error === '' ? null : h('div', { key: 'error', className: 'bt-error bt-reset-error', role: 'alert' }, error),
        h(Actions, { key: 'actions' },
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: close }, t('Close'))),
      ]

  return h('div', { className: 'bt-set-reset' },
    h('button', {
      type: 'button',
      className: 'bt-soft bt-soft-sm bt-reset-open',
      disabled: readOnly,
      onClick: () => { setOpen(true) },
    }, t('Restart (backup first)')),
    open ? h(Section, { title: null, className: 'bt-set-reset-card' }, card.filter(Boolean)) : null)
}
