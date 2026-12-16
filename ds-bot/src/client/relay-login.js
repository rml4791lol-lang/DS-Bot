// The relay's sign-in card: the account name and password, or a token pasted from the
// relay's own console. It uses the question card the chat already shows, over a dim
// backdrop, so it reads as one more card of the same product.
import { createElement as h, useEffect, useRef, useState } from 'react'
import { openPage } from './open-window.js'
import { MaskedInput } from './secret-card.js'
import { hostText, t } from './i18n.js'
import { CloseIcon } from './icons.js'

export function RelayLoginDialog({ actions, leaving }) {
  const [mode, setMode] = useState('password')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState(null)
  const first = useRef(null)
  const card = useRef(null)
  const close = () => actions.closeRelayLogin?.()
  useEffect(() => {
    let live = true
    void Promise.resolve(actions.relayStatus?.()).then(
      value => { if (live) setStatus(value ?? null) },
      () => {},
    )
    return () => { live = false }
  }, [actions])
  useEffect(() => {
    first.current?.focus?.({ preventScroll: true })
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.stopPropagation()
      close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [actions])
  const ready = mode === 'password' ? username.trim() !== '' && password !== '' : key.trim() !== ''
  const run = () => {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    const task = mode === 'password'
      ? actions.relayLogin?.({ username: username.trim(), password })
      : actions.relayKey?.({ key })
    void Promise.resolve(task)
      .then(() => {
        actions.refreshModels?.()
        close()
      }, failure => setError(hostText(failure?.message ?? String(failure))))
      .finally(() => setBusy(false))
  }
  const switchTo = (next) => { setMode(next); setError('') }
  const register = () => {
    if (typeof status?.registerUrl === 'string' && status.registerUrl !== '') openPage(status.registerUrl)
  }
  return h('div', {
    className: 'bt-relay-layer', 'data-leaving': leaving || undefined,
    onMouseDown: event => { if (event.target === event.currentTarget) close() },
  },
  h('div', { ref: card, className: 'bt-q bt-relay-card', role: 'dialog', 'aria-modal': true, 'aria-label': t('Relay account') },
    h('div', { className: 'bt-q-head' },
      h('div', { className: 'bt-q-text' }, h('p', { className: 'bt-q-title' }, t('Relay account'))),
      h('button', { type: 'button', className: 'bt-q-x', 'aria-label': t('Close'), onClick: close }, h(CloseIcon))),
    h('div', { className: 'bt-relay-form', onKeyDown: (event) => { if (event.key === 'Enter') run() } },
      mode === 'password'
        ? h('label', { className: 'bt-relay-field' },
            h('span', { className: 'bt-relay-label' }, t('Account name')),
            h('input', {
              ref: first, className: 'bt-input', type: 'text', value: username, autoComplete: 'username',
              spellCheck: false, placeholder: t('Account name'), 'aria-label': t('Account name'),
              onChange: event => setUsername(event.target.value),
            }))
        : null,
      mode === 'password'
        ? h('label', { className: 'bt-relay-field' },
            h('span', { className: 'bt-relay-label' }, t('Password')),
            h('input', {
              className: 'bt-input', type: 'password', value: password, autoComplete: 'current-password',
              placeholder: t('Password'), 'aria-label': t('Password'),
              onChange: event => setPassword(event.target.value),
            }))
        : h('label', { className: 'bt-q-field bt-secret-field bt-relay-token' },
            h(MaskedInput, {
              value: key, onChange: setKey, onEnter: run, label: t('Relay token'), autoFocus: true,
            })),
      error ? h('div', { className: 'bt-relay-error', role: 'alert' }, error) : null,
      h('div', { className: 'bt-q-foot bt-relay-foot' },
        h('button', {
          type: 'button', className: 'bt-q-btn bt-relay-switch',
          onClick: () => switchTo(mode === 'password' ? 'token' : 'password'),
        }, mode === 'password' ? t('Use a token instead') : t('Use an account and password')),
        status?.registerUrl && mode === 'password'
          ? h('button', { type: 'button', className: 'bt-q-btn bt-relay-register', onClick: register }, t('No account? Register'))
          : null,
        h('button', { type: 'button', className: 'bt-q-submit', disabled: !ready || busy, onClick: run },
          busy ? t('Signing in…') : t('Sign in'))))))
}

export const RELAY_LOGIN_CSS = `
.bt-relay-layer{position:fixed;inset:0;z-index:60;display:grid;place-items:center;padding:16px;background:rgba(0,0,0,.32);animation:bt-veil-in .22s ease-out}
.bt-relay-layer[data-leaving]>[role=dialog]{animation:bt-dialog-sink .16s cubic-bezier(.4,0,1,1) forwards}
.bt-relay-card{max-width:min(400px,calc(100vw - 32px));margin:0;gap:14px}
.bt-relay-form{display:flex;flex-direction:column;gap:10px}
.bt-relay-field{display:flex;flex-direction:column;gap:4px}
.bt-relay-label{font-size:12px;line-height:16px;color:var(--bt-ink-2)}
.bt-relay-field .bt-input{width:100%;box-sizing:border-box}
.bt-relay-token{min-height:36px;align-items:center;gap:8px}
.bt-relay-error{font-size:12px;line-height:17px;color:var(--bt-danger);overflow-wrap:anywhere}
.bt-relay-foot{flex-wrap:wrap;justify-content:space-between;padding:0;gap:6px}
.bt-relay-switch,.bt-relay-register{font-size:12px;line-height:16px;color:var(--bt-ink-2);padding:4px 2px}
.bt-relay-switch:hover,.bt-relay-register:hover{color:var(--bt-ink)}
.bt-relay-foot .bt-q-submit{margin-left:auto}
@media (prefers-reduced-motion:reduce){.bt-relay-layer{animation:none}.bt-relay-layer[data-leaving]>[role=dialog]{animation:none}}
`
