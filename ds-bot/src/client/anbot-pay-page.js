// Anbot account: a user-facing account and plan surface with a separate
// developer console. The host holds the session token; this page only sees the
// connected bit and the account summary the proxy returns. A QR order polls its
// status every 3 seconds; a gateway order opens in an in-app modal that posts the
// form to the gateway, never an external browser.
import { createElement as h, useEffect, useRef, useState } from 'react'
import { hostText, t } from './i18n.js'

const POLL_MS = 3_000
// Already paid but the grant has not landed yet: poll slower, the order is settled.
const POLL_SLOW_MS = 6_000
// The proxy order lives longer; the page gives up on a silent checkout after five
// minutes and asks for a new order.
const ORDER_WARN_MS = 5 * 60 * 1_000
const PUBLIC_MODEL = 'deepseek-v4.1-flash'

const ANBOT_CSS = `
.bt-anbot{display:grid;gap:18px;font-family:var(--bt-font);color:var(--bt-ink)}
.bt-anbot-top{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.bt-anbot-brand{display:flex;align-items:center;gap:11px;min-width:0}
.bt-anbot-mark{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;flex:none;background:linear-gradient(135deg,var(--bt-accent),color-mix(in srgb,var(--bt-accent) 52%,var(--bt-ink)));color:var(--bt-accent-ink);font-size:18px;font-weight:700;letter-spacing:-.04em;box-shadow:0 5px 14px -6px color-mix(in srgb,var(--bt-accent) 65%,transparent)}
.bt-anbot-brand-copy{display:grid;gap:1px;min-width:0}
.bt-anbot-brand-title{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:650;letter-spacing:-.01em}
.bt-anbot-brand-sub{font-size:12px;color:var(--bt-ink-2)}
.bt-anbot-live{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--bt-ink-2)}
.bt-anbot-live::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--bt-green);box-shadow:0 0 0 3px color-mix(in srgb,var(--bt-green) 15%,transparent)}
.bt-anbot-live[data-offline]::before{background:var(--bt-ink-3);box-shadow:none}
.bt-anbot-seg{display:inline-flex;align-items:center;padding:3px;border-radius:10px;background:var(--bt-tag-bg);border:.5px solid var(--bt-line);gap:2px}
.bt-anbot-seg button{border:0;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;font-weight:550;padding:6px 11px;border-radius:8px;cursor:pointer}
.bt-anbot-seg button[data-on]{background:var(--bt-card);color:var(--bt-ink);box-shadow:0 1px 3px rgba(0,0,0,.08)}
.bt-anbot-auth{display:grid;grid-template-columns:1.08fr .92fr;gap:0;overflow:hidden;border:1px solid var(--bt-line);border-radius:18px;background:var(--bt-card);box-shadow:var(--bt-island-shadow)}
.bt-anbot-auth-art{position:relative;display:grid;align-content:space-between;gap:24px;min-height:340px;padding:24px;box-sizing:border-box;color:var(--bt-accent-ink);background:radial-gradient(120% 100% at 0% 0%,color-mix(in srgb,var(--bt-accent) 92%,var(--bt-card)) 0%,var(--bt-accent) 42%,color-mix(in srgb,var(--bt-accent) 45%,var(--bt-ink)) 100%)}
.bt-anbot-auth-art::after{content:"";position:absolute;width:190px;height:190px;border-radius:50%;right:-50px;bottom:-60px;border:34px solid color-mix(in srgb,var(--bt-knob) 12%,transparent);box-shadow:0 0 0 24px color-mix(in srgb,var(--bt-knob) 5%,transparent),0 0 0 64px color-mix(in srgb,var(--bt-knob) 3.5%,transparent)}
.bt-anbot-auth-eyebrow{font-size:11px;font-weight:650;letter-spacing:.15em;text-transform:uppercase;opacity:.7}
.bt-anbot-auth-heading{font-size:27px;line-height:1.15;font-weight:650;letter-spacing:-.035em;max-width:270px}
.bt-anbot-auth-body{font-size:12px;line-height:19px;max-width:260px;opacity:.74}
.bt-anbot-auth-chips{display:flex;flex-wrap:wrap;gap:7px;position:relative;z-index:1}
.bt-anbot-auth-chip{font-size:11px;padding:5px 8px;border-radius:999px;border:1px solid color-mix(in srgb,var(--bt-knob) 24%,transparent);background:color-mix(in srgb,var(--bt-knob) 10%,transparent);backdrop-filter:blur(8px)}
.bt-anbot-auth-form{padding:26px 24px;display:grid;align-content:center;gap:12px}
.bt-anbot-auth-title{font-size:20px;font-weight:650;letter-spacing:-.025em}
.bt-anbot-auth-sub{font-size:12px;line-height:18px;color:var(--bt-ink-2);margin-top:-6px}
.bt-anbot-tabs{display:flex;gap:16px;border-bottom:1px solid var(--bt-line);margin:2px 0 4px}
.bt-anbot-tabs button{border:0;background:none;padding:0 0 8px;color:var(--bt-ink-3);font:inherit;font-size:12px;font-weight:550;cursor:pointer;border-bottom:2px solid transparent}
.bt-anbot-tabs button[data-on]{color:var(--bt-ink);border-bottom-color:var(--bt-accent)}
.bt-anbot-field{display:grid;gap:5px}
.bt-anbot-field label{font-size:11px;color:var(--bt-ink-2)}
.bt-anbot-input-wrap{position:relative;display:flex;align-items:center}
.bt-anbot-input{width:100%;box-sizing:border-box;min-height:38px;border:.5px solid var(--bt-line-2);border-radius:8px;background:var(--bt-main);color:var(--bt-ink);font:inherit;font-size:13px;padding:7px 11px;outline:none}
.bt-anbot-input:focus{border-color:color-mix(in srgb,var(--bt-accent) 55%,var(--bt-line-2));box-shadow:0 0 0 3px var(--bt-accent-soft)}
.bt-anbot-input[data-error]{border-color:var(--bt-danger)}
.bt-anbot-eye{position:absolute;right:5px;border:0;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:11px;padding:6px;cursor:pointer}
.bt-anbot-error{font-size:11px;line-height:16px;color:var(--bt-danger)}
.bt-anbot-note{font-size:11px;line-height:17px;color:var(--bt-ink-2)}
.bt-anbot-fine{font-size:10px;line-height:15px;color:var(--bt-ink-3)}
.bt-anbot-primary{border:0;border-radius:8px;background:var(--bt-accent);color:var(--bt-accent-ink);font:inherit;font-size:13px;font-weight:600;min-height:38px;padding:7px 14px;cursor:pointer;box-shadow:0 5px 12px -7px color-mix(in srgb,var(--bt-accent) 70%,transparent)}
.bt-anbot-primary:disabled{opacity:.45;box-shadow:none;cursor:default}
.bt-anbot-secondary{border:.5px solid var(--bt-line-2);border-radius:8px;background:var(--bt-card);color:var(--bt-ink);font:inherit;font-size:12px;font-weight:550;min-height:34px;padding:6px 11px;cursor:pointer}
.bt-anbot-secondary:disabled{opacity:.5;cursor:default}
.bt-anbot-overview{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(240px,.8fr);gap:12px}
.bt-anbot-quota{position:relative;overflow:hidden;border:1px solid color-mix(in srgb,var(--bt-accent) 18%,var(--bt-line));border-radius:16px;background:linear-gradient(145deg,color-mix(in srgb,var(--bt-accent) 8%,var(--bt-card)),var(--bt-card));padding:18px 19px;display:grid;gap:13px}
.bt-anbot-quota::after{content:"";position:absolute;width:150px;height:150px;right:-54px;top:-58px;border-radius:50%;border:22px solid color-mix(in srgb,var(--bt-accent) 10%,transparent)}
.bt-anbot-eyebrow{font-size:10px;font-weight:650;letter-spacing:.12em;text-transform:uppercase;color:var(--bt-ink-2)}
.bt-anbot-quota-line{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;position:relative;z-index:1}
.bt-anbot-quota-number{font-size:34px;line-height:1;font-weight:650;letter-spacing:-.055em}
.bt-anbot-quota-unit{font-size:12px;color:var(--bt-ink-2)}
.bt-anbot-bar{height:7px;border-radius:999px;background:color-mix(in srgb,var(--bt-ink) 8%,transparent);overflow:hidden;position:relative;z-index:1}
.bt-anbot-bar span{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--bt-accent),color-mix(in srgb,var(--bt-accent) 58%,var(--bt-green)));min-width:3px}
.bt-anbot-quota-meta{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:11px;color:var(--bt-ink-2);position:relative;z-index:1}
.bt-anbot-side-card{border:1px solid var(--bt-line);border-radius:16px;background:var(--bt-card);padding:18px 19px;display:grid;gap:12px}
.bt-anbot-side-value{font-size:21px;font-weight:650;letter-spacing:-.025em}
.bt-anbot-side-row{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:11px;color:var(--bt-ink-2)}
.bt-anbot-badge{display:inline-flex;align-items:center;gap:4px;border-radius:999px;font-size:10px;font-weight:600;padding:3px 7px;background:var(--bt-accent-soft);color:var(--bt-accent)}
.bt-anbot-section-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin:2px 2px -7px}
.bt-anbot-section-title{font-size:13px;font-weight:650}
.bt-anbot-section-sub{font-size:11px;color:var(--bt-ink-2)}
.bt-anbot-plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.bt-anbot-plan{position:relative;display:grid;gap:11px;border:1px solid var(--bt-line);border-radius:16px;background:var(--bt-card);padding:15px 15px 14px;min-width:0;transition:border-color .12s ease,transform .12s ease,box-shadow .12s ease}
.bt-anbot-plan:hover{border-color:var(--bt-line-2);transform:translateY(-1px)}
.bt-anbot-plan[data-featured]{border-color:color-mix(in srgb,var(--bt-accent) 45%,var(--bt-line));box-shadow:0 12px 28px -20px color-mix(in srgb,var(--bt-accent) 60%,transparent)}
.bt-anbot-plan-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.bt-anbot-plan-title{font-size:13px;font-weight:650;line-height:17px}
.bt-anbot-plan-sub{font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-anbot-plan-quota{display:flex;align-items:baseline;gap:5px}
.bt-anbot-plan-quota strong{font-size:22px;letter-spacing:-.04em}
.bt-anbot-plan-quota span{font-size:10px;color:var(--bt-ink-2)}
.bt-anbot-plan-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:1px}
.bt-anbot-price{font-size:15px;font-weight:650;white-space:nowrap}
.bt-anbot-price small{font-size:10px;font-weight:450;color:var(--bt-ink-2)}
.bt-anbot-buy{border:0;border-radius:8px;background:var(--bt-accent);color:var(--bt-accent-ink);font:inherit;font-size:11px;font-weight:600;min-height:30px;padding:5px 9px;cursor:pointer}
.bt-anbot-buy:disabled{opacity:.42;cursor:default}
.bt-anbot-hidden{padding:16px 18px;border:1px dashed var(--bt-line-2);border-radius:12px;background:color-mix(in srgb,var(--bt-card) 72%,var(--bt-main));display:grid;gap:4px}
.bt-anbot-hidden strong{font-size:12px;font-weight:600}
.bt-anbot-confirm{display:grid;gap:10px;padding:15px;border:1px solid color-mix(in srgb,var(--bt-accent) 30%,var(--bt-line));border-radius:12px;background:var(--bt-card)}
.bt-anbot-confirm-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.bt-anbot-qr{display:grid;justify-items:center;gap:10px;padding:8px 0 2px}
.bt-anbot-qr-card{border:1px solid var(--bt-line);border-radius:16px;background:var(--bt-card);padding:18px;display:grid;justify-items:center;gap:11px;max-width:360px;margin:0 auto}
.bt-anbot-qr img{width:min(240px,100%);border-radius:12px;display:block}
.bt-anbot-developer{border:1px solid var(--bt-line);border-radius:16px;background:var(--bt-card);overflow:hidden}
.bt-anbot-dev-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-bottom:1px solid var(--bt-line);background:color-mix(in srgb,var(--bt-tag-bg) 60%,var(--bt-card))}
.bt-anbot-dev-title{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:650}
.bt-anbot-dev-body{display:grid;gap:13px;padding:15px 16px}
.bt-anbot-switch-row{display:flex;align-items:center;justify-content:space-between;gap:16px}
.bt-anbot-switch-copy{display:grid;gap:3px;max-width:440px}
.bt-anbot-switch-copy strong{font-size:12px;font-weight:600}
.bt-anbot-switch-copy span{font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-anbot-switch{position:relative;width:38px;height:22px;border-radius:999px;border:0;background:var(--bt-line-2);cursor:pointer;flex:none;transition:background-color .12s ease}
.bt-anbot-switch::after{content:"";position:absolute;width:16px;height:16px;border-radius:50%;top:3px;left:3px;background:var(--bt-knob);box-shadow:var(--bt-card-shadow);transition:transform .12s ease}
.bt-anbot-switch[data-on]{background:var(--bt-accent)}
.bt-anbot-switch[data-on]::after{transform:translateX(16px)}
.bt-anbot-code{display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px solid var(--bt-line);border-radius:8px;background:var(--bt-main);padding:8px 10px}
.bt-anbot-code code{font-family:var(--bt-mono);font-size:11px;color:var(--bt-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-anbot-code button{border:0;background:transparent;color:var(--bt-accent);font:inherit;font-size:11px;font-weight:600;cursor:pointer;flex:none}
.bt-anbot-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.bt-anbot-kv{display:grid;gap:3px;padding:10px 11px;border:1px solid var(--bt-line);border-radius:8px;background:var(--bt-main)}
.bt-anbot-kv span{font-size:10px;color:var(--bt-ink-3)}
.bt-anbot-kv strong{font-size:11px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-anbot-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.bt-anbot-modal{position:fixed;inset:0;z-index:60;display:grid;place-items:center;background:rgba(0,0,0,.45);padding:24px}
.bt-anbot-modal-card{width:min(720px,100%);height:min(70vh,640px);display:grid;grid-template-rows:auto 1fr;background:var(--bt-card);border-radius:16px;overflow:hidden}
.bt-anbot-modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-bottom:1px solid var(--bt-line)}
.bt-anbot-modal-body{min-height:0}
.bt-anbot-modal-body iframe{width:100%;height:100%;border:0}
@media(max-width:760px){
  .bt-anbot-auth{grid-template-columns:1fr}
  .bt-anbot-auth-art{min-height:190px;padding:18px}
  .bt-anbot-auth-heading{font-size:22px}
  .bt-anbot-auth-chips{display:none}
  .bt-anbot-overview{grid-template-columns:1fr}
  .bt-anbot-plans{grid-template-columns:1fr}
  .bt-anbot-grid2{grid-template-columns:1fr}
}
`

const money = (amount, currency) => {
  if (typeof amount !== 'number') return '—'
  if ((currency ?? 'CNY') === 'CNY') return `¥${amount.toFixed(2)}`
  return `${currency} ${amount.toFixed(2)}`
}

const tokenCount = value => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (value >= 1_000_000) {
    const n = value / 1_000_000
    return `${Number.isInteger(n) ? n : n.toFixed(1)}M`
  }
  if (value >= 1_000) return `${(value / 1_000).toFixed(value % 1000 === 0 ? 0 : 1)}K`
  return value.toLocaleString()
}

const planDuration = plan => {
  const unit = plan?.duration?.unit
  const value = plan?.duration?.value
  if (!unit || !value) return ''
  return `${value} ${t(unit)}`
}

const planNote = plan => {
  const parts = []
  if (plan.quotaTotal !== undefined) parts.push(`${tokenCount(plan.quotaTotal)} ${t('tokens')}`)
  if (plan.quotaReset === 'monthly') parts.push(t('monthly'))
  else if (planDuration(plan)) parts.push(planDuration(plan))
  return parts.filter(Boolean).join(' · ')
}

function PlanCard({ plan, featured, busy, hidden, onPick }) {
  const quota = typeof plan.quotaTotal === 'number' ? plan.quotaTotal : 0
  return h('div', { className: 'bt-anbot-plan', 'data-featured': featured ? 'true' : undefined },
    h('div', { className: 'bt-anbot-plan-top' },
      h('div', { style: { display: 'grid', gap: '2px', minWidth: 0 } },
        h('span', { className: 'bt-anbot-plan-title' }, plan.title ?? `Plan ${plan.id}`),
        plan.subtitle ? h('span', { className: 'bt-anbot-plan-sub' }, plan.subtitle) : null),
      featured ? h('span', { className: 'bt-anbot-badge' }, t('Recommended')) : null),
    h('div', { style: { display: 'grid', gap: '5px' } },
      h('div', { className: 'bt-anbot-plan-quota' }, h('strong', null, tokenCount(quota)), h('span', null, t('tokens'))),
      h('span', { className: 'bt-anbot-plan-sub' }, planNote(plan))),
    hidden
      ? h('div', { className: 'bt-anbot-note' }, t('Commercial details hidden'))
      : h('div', { className: 'bt-anbot-plan-foot' },
        h('span', { className: 'bt-anbot-price' }, money(plan.price, plan.currency)),
        h('button', {
          type: 'button', className: 'bt-anbot-buy', disabled: busy,
          onClick: () => onPick(plan),
        }, t('Choose')))
  )
}

// The gateway checkout posts its hidden form into the iframe inside the modal. The
// iframe never leaves the app; closing the modal cancels the order.
function GatewayModal({ order, onClose }) {
  const formRef = useRef(null)
  const page = order?.page
  useEffect(() => {
    const form = formRef.current
    if (form) {
      const timer = setTimeout(() => form.submit(), 0)
      return () => clearTimeout(timer)
    }
  }, [page?.url])
  if (!page) return null
  const fields = typeof page.fields === 'object' && page.fields !== null ? Object.entries(page.fields) : []
  return h('div', { className: 'bt-anbot-modal', onMouseDown: event => { if (event.target === event.currentTarget) onClose() } },
    h('div', { className: 'bt-anbot-modal-card', role: 'dialog', 'aria-modal': true, 'aria-label': t('Checkout') },
      h('div', { className: 'bt-anbot-modal-head' },
        h('strong', null, t('Complete payment')),
        h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Close'), onClick: onClose }, '✕')),
      h('div', { className: 'bt-anbot-modal-body' },
        h('iframe', { name: 'anbot-gateway', title: t('Checkout') }),
        h('form', { ref: formRef, method: page.method ?? 'POST', action: page.url ?? '', target: 'anbot-gateway', style: { display: 'none' } },
          fields.map(([name, value]) => h('input', { key: name, type: 'hidden', name, value: String(value ?? '') }))))))
}

export function AnbotPayPage({ actions }) {
  const [status, setStatus] = useState(null)
  const [plans, setPlans] = useState([])
  const [confirmPlan, setConfirmPlan] = useState(null)
  const [grantPending, setGrantPending] = useState(false)
  const [order, setOrder] = useState(null)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [authMode, setAuthMode] = useState('signin')
  const [endpoint, setEndpoint] = useState('')
  const [viewMode, setViewMode] = useState('user')
  const [hideCommercial, setHideCommercial] = useState(false)
  const [copied, setCopied] = useState('')
  const live = useRef(false)
  const generation = useRef(0)
  const busyRef = useRef(null)
  const pollTimer = useRef(0)
  const warnTimer = useRef(0)
  const orderRef = useRef(null)

  const clearTimers = () => { clearTimeout(pollTimer.current); clearTimeout(warnTimer.current); pollTimer.current = 0; warnTimer.current = 0 }

  const refresh = async () => {
    const next = await actions.anbotStatus()
    if (!live.current) return
    setStatus(next)
    setEndpoint(next.proxyBase ?? '')
    setViewMode(next.viewMode === 'developer' ? 'developer' : 'user')
    setHideCommercial(next.hideCommercial === true)
    if (next.connected) {
      try {
        const list = await actions.anbotPlans()
        if (live.current) setPlans(list.plans ?? [])
      } catch { /* keep the last plan list */ }
    }
  }

  const stopOrder = () => {
    clearTimers()
    orderRef.current = null
    setOrder(null)
    setGrantPending(false)
  }

  const cancelOrder = async (orderId) => {
    const id = orderId ?? orderRef.current?.orderId
    stopOrder()
    if (!id) return
    try { await actions.anbotOrderCancel({ orderId: id }) } catch { /* the order expires on its own */ }
  }

  useEffect(() => {
    live.current = true
    void refresh().catch(() => {})
    return () => {
      live.current = false
      generation.current++
      clearTimers()
      const pending = orderRef.current
      if (pending && (pending.status === 'pending')) void actions.anbotOrderCancel?.({ orderId: pending.orderId }).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const operate = async (kind, body) => {
    if (busyRef.current !== null) return
    const version = ++generation.current
    busyRef.current = kind
    setBusy(kind)
    setError('')
    setNotice('')
    try {
      const next = await ({
        'sign-in': () => actions.anbotSignIn(body),
        'register': () => actions.anbotRegister(body),
        'sign-out': () => actions.anbotSignOut(),
        'save-endpoint': () => actions.setAnbotConfig({ proxyBase: body.proxyBase }),
        'save-view': () => actions.setAnbotConfig({ viewMode: body.viewMode }),
        'save-commercial': () => actions.setAnbotConfig({ hideCommercial: body.hideCommercial }),
        'connect-provider': () => actions.anbotConnectProvider(),
      })[kind]()
      if (live.current && version === generation.current) {
        if (kind === 'sign-out') { setStatus({ connected: false, proxyBase: status?.proxyBase }); setConfirmPlan(null); setPlans([]) }
        await refresh()
      }
      return next
    } catch (failure) {
      if (live.current && version === generation.current) setError(hostText(failure?.message ?? String(failure)))
    } finally {
      if (live.current && version === generation.current) { busyRef.current = null; setBusy(null) }
    }
  }

  const submitAuth = async () => {
    if (busyRef.current !== null) return
    if (username.trim() === '' || password === '') { setError(t('Enter the username and password')); return }
    if (authMode === 'signup') {
      if (password !== confirmPassword) { setError(t('Passwords do not match.')); return }
      if (username.trim().length < 3 || password.length < 8) {
        setError(t('Use at least 3 characters for the username and 8 for the password.'))
        return
      }
      const created = await operate('register', { username: username.trim(), password })
      if (created === undefined) return
    }
    await operate('sign-in', { username: username.trim(), password })
  }

  const pollOrder = async (orderId) => {
    let current
    try { current = await actions.anbotOrderStatus({ orderId }) } catch { return }
    if (!live.current || orderRef.current?.orderId !== orderId) return
    if (current.status === 'paid') {
      stopOrder()
      setNotice(t('Payment received. Thank you.'))
      await refresh().catch(() => {})
      return
    }
    if (current.status === 'paid_pending_grant') {
      orderRef.current = { ...orderRef.current, status: current.status }
      setGrantPending(true)
      setNotice(t('Paid, waiting for the subscription to land.'))
      pollTimer.current = setTimeout(() => void pollOrder(orderId), POLL_SLOW_MS)
      return
    }
    if (current.status === 'expired' || current.status === 'cancelled' || current.status === 'failed') {
      stopOrder()
      setNotice(current.status === 'cancelled' ? t('Order cancelled.') : t('The order expired before payment arrived. Place a new order.'))
      return
    }
    pollTimer.current = setTimeout(() => void pollOrder(orderId), POLL_MS)
  }

  const placeOrder = async (plan) => {
    if (busyRef.current !== null) return
    const version = ++generation.current
    busyRef.current = 'order'
    setBusy('order')
    setError('')
    setNotice('')
    try {
      const placed = await actions.anbotOrder({ planId: plan.id, method: 'wxpay' })
      if (!live.current || version !== generation.current) return
      orderRef.current = placed
      setOrder(placed)
      setConfirmPlan(null)
      setGrantPending(false)
      clearTimers()
      pollTimer.current = setTimeout(() => void pollOrder(placed.orderId), POLL_MS)
      warnTimer.current = setTimeout(() => {
        if (orderRef.current?.orderId !== placed.orderId) return
        if (orderRef.current?.status === 'paid_pending_grant') return
        void cancelOrder(placed.orderId)
        if (live.current) setNotice(t('The order expired before payment arrived. Place a new order.'))
      }, ORDER_WARN_MS)
    } catch (failure) {
      if (live.current && version === generation.current) setError(hostText(failure?.message ?? String(failure)))
    } finally {
      if (live.current && version === generation.current) { busyRef.current = null; setBusy(null) }
    }
  }

  const copy = async (value, key) => {
    try { await navigator.clipboard.writeText(value); setCopied(key); setTimeout(() => setCopied(''), 1600) } catch { /* clipboard can be unavailable */ }
  }

  const connected = status?.connected === true
  const account = status?.user
  const subscription = status?.subscription
  const active = Array.isArray(subscription?.active) ? subscription.active[0] : undefined
  const sortedPlans = [...plans].sort((a, b) => (a.price ?? 0) - (b.price ?? 0))
  const activePlan = active ? sortedPlans.find(plan => plan.id === active.planId) : undefined
  const total = active ? Number(active.amountTotal ?? activePlan?.quotaTotal ?? 0) : 0
  const used = active ? Number(active.amountUsed ?? 0) : 0
  const remaining = Math.max(0, total - used)
  const usedPct = total > 0 ? Math.min(100, (used / total) * 100) : 0
  const planName = active?.planTitle || activePlan?.title || t('Current plan')
  const savingEndpoint = busy === 'save-endpoint'
  const savingView = busy === 'save-view'
  const savingCommercial = busy === 'save-commercial'
  const developer = viewMode === 'developer'

  const brand = h('div', { className: 'bt-anbot-brand' },
    h('div', { className: 'bt-anbot-mark', 'aria-hidden': 'true' }, 'A'),
    h('div', { className: 'bt-anbot-brand-copy' },
      h('div', { className: 'bt-anbot-brand-title' },
        h('span', null, t('Anbot account')),
        h('span', { className: 'bt-anbot-live', 'data-offline': connected ? undefined : 'true' },
          connected ? t('Connected') : t('Not signed in'))),
      h('span', { className: 'bt-anbot-brand-sub' }, developer ? t('Developer view') : t('User view'))))

  const modeSwitch = h('div', { className: 'bt-anbot-seg', role: 'group', 'aria-label': t('View mode') },
    h('button', {
      type: 'button', 'data-on': !developer ? 'true' : undefined, disabled: savingView,
      onClick: () => { setViewMode('user'); void operate('save-view', { viewMode: 'user' }) },
    }, t('User view')),
    h('button', {
      type: 'button', 'data-on': developer ? 'true' : undefined, disabled: savingView,
      onClick: () => { setViewMode('developer'); void operate('save-view', { viewMode: 'developer' }) },
    }, t('Developer view')))

  const authForm = h('div', { className: 'bt-anbot-auth-form' },
    h('div', null,
      h('div', { className: 'bt-anbot-auth-title' }, authMode === 'signin' ? t('Welcome back') : t('Create your account')),
      h('div', { className: 'bt-anbot-auth-sub' }, authMode === 'signin'
        ? t('Sign in to see your plan, quota, and payment history.')
        : t('Create an account to claim your first 3M tokens.'))),
    h('div', { className: 'bt-anbot-tabs' },
      h('button', { type: 'button', 'data-on': authMode === 'signin' ? 'true' : undefined, onClick: () => { setAuthMode('signin'); setError('') } }, t('Sign in')),
      h('button', { type: 'button', 'data-on': authMode === 'signup' ? 'true' : undefined, onClick: () => { setAuthMode('signup'); setError('') } }, t('Create account'))),
    h('div', { className: 'bt-anbot-field' },
      h('label', { htmlFor: 'anbot-username' }, t('Username')),
      h('input', {
        id: 'anbot-username', className: 'bt-anbot-input', value: username, autoComplete: 'username', spellCheck: false,
        'data-error': error && username.trim() === '' ? 'true' : undefined,
        onChange: event => setUsername(event.target.value),
      })),
    h('div', { className: 'bt-anbot-field' },
      h('label', { htmlFor: 'anbot-password' }, t('Password')),
      h('div', { className: 'bt-anbot-input-wrap' },
        h('input', {
          id: 'anbot-password', className: 'bt-anbot-input', type: showPassword ? 'text' : 'password', value: password,
          autoComplete: authMode === 'signup' ? 'new-password' : 'current-password',
          onChange: event => setPassword(event.target.value),
          onKeyDown: event => { if (event.key === 'Enter' && authMode === 'signin') void submitAuth() },
        }),
        h('button', { type: 'button', className: 'bt-anbot-eye', onClick: () => setShowPassword(value => !value), 'aria-label': showPassword ? t('Hide password') : t('Show password') },
          showPassword ? t('Hide') : t('Show')))),
    authMode === 'signup' ? h('div', { className: 'bt-anbot-field' },
      h('label', { htmlFor: 'anbot-confirm-password' }, t('Confirm password')),
      h('input', {
        id: 'anbot-confirm-password', className: 'bt-anbot-input', type: showPassword ? 'text' : 'password', value: confirmPassword,
        autoComplete: 'new-password',
        onChange: event => setConfirmPassword(event.target.value),
        onKeyDown: event => { if (event.key === 'Enter') void submitAuth() },
      })) : null,
    error ? h('div', { className: 'bt-anbot-error', role: 'alert' }, error) : null,
    notice ? h('div', { className: 'bt-anbot-note', role: 'status' }, notice) : null,
    h('button', {
      type: 'button', className: 'bt-anbot-primary', disabled: busy !== null,
      onClick: () => void submitAuth(),
    }, busy === 'sign-in' ? t('Signing in…') : busy === 'register' ? t('Creating account…') : authMode === 'signin' ? t('Sign in') : t('Create account')),
    h('div', { className: 'bt-anbot-fine' }, t('Your session stays on this computer.')),
    developer ? h('div', { style: { marginTop: '4px', paddingTop: '12px', borderTop: '1px solid var(--bt-line)' } },
      h('div', { className: 'bt-anbot-field' },
        h('label', { htmlFor: 'anbot-endpoint' }, t('Developer proxy address')),
        h('div', { style: { display: 'flex', gap: '7px' } },
          h('input', {
            id: 'anbot-endpoint', className: 'bt-anbot-input', value: endpoint, spellCheck: false, autoComplete: 'off',
            onChange: event => setEndpoint(event.target.value),
          }),
          h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: savingEndpoint, onClick: () => void operate('save-endpoint', { proxyBase: endpoint }) }, t('Save'))))) : null)

  const authPanel = h('div', { className: 'bt-anbot-auth' },
    h('div', { className: 'bt-anbot-auth-art' },
      h('div', null,
        h('div', { className: 'bt-anbot-auth-eyebrow' }, 'ANBOT CLOUD'),
        h('div', { className: 'bt-anbot-auth-heading' }, t('One account for your Anbot workspace.')),
        h('div', { className: 'bt-anbot-auth-body', style: { marginTop: '12px' } }, t('A clean quota, one reliable model, and a checkout that stays inside the app.'))),
      h('div', { className: 'bt-anbot-auth-chips' },
        h('span', { className: 'bt-anbot-auth-chip' }, '3M tokens'),
        h('span', { className: 'bt-anbot-auth-chip' }, 'DeepSeek Flash 4.1'),
        h('span', { className: 'bt-anbot-auth-chip' }, t('In-app checkout'))),
      h('div', { className: 'bt-anbot-auth-body' }, t('Your password goes to the relay once and is never stored on this computer.'))),
    authForm)

  const overview = h('div', { className: 'bt-anbot-overview' },
    h('div', { className: 'bt-anbot-quota' },
      h('div', { className: 'bt-anbot-eyebrow' }, t('Available quota')),
      h('div', { className: 'bt-anbot-quota-line' },
        h('span', { className: 'bt-anbot-quota-number' }, tokenCount(remaining)),
        h('span', { className: 'bt-anbot-quota-unit' }, t('tokens remaining'))),
      h('div', { className: 'bt-anbot-bar', role: 'progressbar', 'aria-valuenow': Math.round(usedPct), 'aria-valuemin': 0, 'aria-valuemax': 100 },
        h('span', { style: { width: `${usedPct}%` } })),
      h('div', { className: 'bt-anbot-quota-meta' },
        h('span', null, active ? (hideCommercial ? t('Active quota') : planName) : t('No active plan')),
        h('span', null, active ? t('{used} used of {total}', { used: tokenCount(used), total: tokenCount(total) }) : t('Choose a plan to start'))),
      active?.endTime ? h('div', { className: 'bt-anbot-fine' }, t('Renews or expires {date}', { date: new Date(active.endTime * (active.endTime < 10_000_000_000 ? 1000 : 1)).toLocaleDateString() })) : null),
    !hideCommercial ? h('div', { className: 'bt-anbot-side-card' },
      h('div', { className: 'bt-anbot-eyebrow' }, t('Account balance')),
      h('div', { className: 'bt-anbot-side-value' }, money(account?.balance, account?.currency ?? 'CNY')),
      h('div', { className: 'bt-anbot-side-row' }, h('span', null, t('Signed in as')), h('span', null, account?.displayName || account?.username || '—')),
      h('div', { className: 'bt-anbot-side-row' }, h('span', null, t('Model access')), h('span', { className: 'bt-anbot-badge' }, 'DeepSeek Flash 4.1')),
      h('div', { className: 'bt-anbot-actions' },
        h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null, onClick: () => void operate('connect-provider') }, t('Add model route')),
        h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null, onClick: () => void operate('sign-out') }, t('Sign out'))))
    : h('div', { className: 'bt-anbot-side-card' },
      h('div', { className: 'bt-anbot-eyebrow' }, t('Account')),
      h('div', { className: 'bt-anbot-side-value' }, account?.displayName || account?.username || '—'),
      h('div', { className: 'bt-anbot-note' }, t('Commercial details are hidden by the developer.')),
      h('div', { className: 'bt-anbot-actions' },
        h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null, onClick: () => void operate('sign-out') }, t('Sign out')))))

  const plansSection = !hideCommercial
    ? h('div', { style: { display: 'grid', gap: '10px' } },
      h('div', { className: 'bt-anbot-section-head' },
        h('div', null,
          h('div', { className: 'bt-anbot-section-title' }, t('Plans')),
          h('div', { className: 'bt-anbot-section-sub' }, t('Every plan starts with 3M tokens — no expiry traps.'))),
        h('span', { className: 'bt-anbot-note' }, t('WeChat Pay online'))),
      sortedPlans.length === 0
        ? h('div', { className: 'bt-anbot-note' }, t('No plans are available right now.'))
        : h('div', { className: 'bt-anbot-plans' }, sortedPlans.map((plan, index) => h(PlanCard, {
          key: plan.id, plan, featured: index === 0, busy: busy !== null, hidden: false, onPick: () => setConfirmPlan(plan),
        }))),
      confirmPlan ? h('div', { className: 'bt-anbot-confirm' },
        h('div', { className: 'bt-anbot-confirm-row' },
          h('div', { style: { display: 'grid', gap: '3px' } },
            h('strong', { style: { fontSize: '13px' } }, confirmPlan.title ?? `Plan ${confirmPlan.id}`),
            h('span', { className: 'bt-anbot-note' }, planNote(confirmPlan))),
          h('span', { className: 'bt-anbot-price' }, money(confirmPlan.price, confirmPlan.currency))),
        h('div', { className: 'bt-anbot-actions', style: { justifyContent: 'flex-end' } },
          h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null, onClick: () => setConfirmPlan(null) }, t('Cancel')),
          h('button', { type: 'button', className: 'bt-anbot-primary', disabled: busy !== null, onClick: () => void placeOrder(confirmPlan) },
            busy === 'order' ? t('Creating order…') : t('Pay {amount}', { amount: money(confirmPlan.price, confirmPlan.currency) }))))
      : null)
    : h('div', { className: 'bt-anbot-hidden' },
      h('strong', null, t('Commercial information hidden')),
      h('span', { className: 'bt-anbot-note' }, t('Your quota and usage stay available. Prices, plans, balance, and the payment entry are hidden by the developer.')))

  const developerPanel = developer ? h('div', { className: 'bt-anbot-developer' },
    h('div', { className: 'bt-anbot-dev-head' },
      h('div', { className: 'bt-anbot-dev-title' }, t('Developer console')),
      h('span', { className: 'bt-anbot-badge' }, t('Local setting'))),
    h('div', { className: 'bt-anbot-dev-body' },
      h('div', { className: 'bt-anbot-switch-row' },
        h('div', { className: 'bt-anbot-switch-copy' },
          h('strong', null, t('Hide commercial information')),
          h('span', null, t('When enabled, users see quota and usage only — no prices, plans, balance, or payment entry.'))),
        h('button', {
          type: 'button', className: 'bt-anbot-switch', 'data-on': hideCommercial ? 'true' : undefined,
          'aria-label': t('Hide commercial information'), 'aria-pressed': hideCommercial ? 'true' : 'false',
          disabled: savingCommercial,
          onClick: () => {
            const next = !hideCommercial
            setHideCommercial(next)
            void operate('save-commercial', { hideCommercial: next })
          },
        })),
      h('div', { className: 'bt-anbot-grid2' },
        h('div', { className: 'bt-anbot-kv' }, h('span', null, t('API base')), h('strong', null, `${endpoint}/v1`)),
        h('div', { className: 'bt-anbot-kv' }, h('span', null, t('Public model')), h('strong', null, PUBLIC_MODEL))),
      h('div', { className: 'bt-anbot-code' },
        h('code', null, `${endpoint}/v1`),
        h('button', { type: 'button', onClick: () => void copy(`${endpoint}/v1`, 'base') }, copied === 'base' ? t('Copied') : t('Copy'))),
      h('div', { className: 'bt-anbot-code' },
        h('code', null, PUBLIC_MODEL),
        h('button', { type: 'button', onClick: () => void copy(PUBLIC_MODEL, 'model') }, copied === 'model' ? t('Copied') : t('Copy'))),
      h('div', { className: 'bt-anbot-field' },
        h('label', { htmlFor: 'anbot-endpoint-dev' }, t('Proxy address')),
        h('div', { style: { display: 'flex', gap: '7px' } },
          h('input', {
            id: 'anbot-endpoint-dev', className: 'bt-anbot-input', value: endpoint, spellCheck: false, autoComplete: 'off',
            onChange: event => setEndpoint(event.target.value),
          }),
          h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: savingEndpoint, onClick: () => void operate('save-endpoint', { proxyBase: endpoint }) }, t('Save'))),
        h('div', { className: 'bt-anbot-fine' }, t('Leave as default unless the proxy moved.'))),
      h('div', { className: 'bt-anbot-actions' },
        h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null, onClick: () => void operate('connect-provider') }, t('Add model route')),
        h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null, onClick: () => void operate('sign-out') }, t('Sign out'))),
      hideCommercial ? h('div', { className: 'bt-anbot-hidden' },
        h('strong', null, t('User preview: commercial details hidden')),
        h('span', { className: 'bt-anbot-note' }, t('Users will see the quota card and account label only.'))) : null))
    : null

  const checkout = order && !hideCommercial ? h('div', { className: 'bt-anbot-qr-card' },
    h('div', { style: { display: 'grid', gap: '3px', justifyItems: 'center' } },
      h('span', { className: 'bt-anbot-eyebrow' }, t('Checkout')),
      h('span', { className: 'bt-anbot-price', style: { fontSize: '20px' } }, money(order.amount, order.currency))),
    order.mode === 'qr' && order.qr?.image ? h('img', { src: order.qr.image, alt: t('WeChat Pay QR code') }) : null,
    order.mode === 'qr' ? h('span', { className: 'bt-anbot-note' }, t('Scan with WeChat to pay {amount}', { amount: money(order.amount, order.currency) })) : null,
    grantPending ? h('span', { className: 'bt-anbot-note', style: { color: 'var(--bt-accent)' } }, t('Paid, waiting for the subscription to land.')) : null,
    h('div', { className: 'bt-anbot-actions', style: { justifyContent: 'center' } },
      h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null, onClick: () => void pollOrder(order.orderId) }, t('I have paid, refresh')),
      h('button', { type: 'button', className: 'bt-anbot-secondary', disabled: busy !== null || grantPending, onClick: () => void cancelOrder() }, t('Cancel payment')))) : null

  return h('div', { className: 'bt-anbot' },
    h('style', { 'data-ds-bot': 'anbot-pay' }, ANBOT_CSS),
    h('div', { className: 'bt-anbot-top' }, brand, h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } }, modeSwitch)),

    status === null ? h('div', { className: 'bt-anbot-note' }, t('Checking account…')) : null,

    status !== null && !connected ? authPanel : null,

    connected ? h('div', { style: { display: 'grid', gap: '18px' } },
      h('div', { className: 'bt-anbot-section-head' }, h('div', null,
        h('div', { className: 'bt-anbot-section-title' }, t('Account overview')),
        h('div', { className: 'bt-anbot-section-sub' }, hideCommercial ? t('Quota and usage at a glance.') : t('Quota, plan, and balance at a glance.'))),
        h('span', { className: 'bt-anbot-live' }, t('Synced'))),
      overview,
      plansSection,
      developerPanel,
      checkout,
      notice ? h('div', { className: 'bt-anbot-note', role: 'status' }, notice) : null,
      error ? h('div', { className: 'bt-anbot-error', role: 'alert' }, error) : null) : null,

    order && !hideCommercial && order.mode === 'page' ? h(GatewayModal, { order, onClose: () => void cancelOrder() }) : null)
}
