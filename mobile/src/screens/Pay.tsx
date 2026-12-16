import { Children, Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import { useTeam } from '../team/context.tsx'
import { t } from '../ui/i18n.ts'
import { ChevronLeftIcon } from '../ui/icons.tsx'
import { radius, shadow, type as typeScale, useTheme } from '../ui/tokens.ts'

// Shapes follow docs/anbot-pay-api.md §2.1. The host endpoint names and payloads
// are shared with the desktop client; this screen only renders what the host returns.

interface AnbotUser {
  id?: number
  username?: string
  displayName?: string
  balance?: number
  currency?: string
  group?: string
}

interface AnbotSubscription {
  id?: string
  planId?: number
  planTitle?: string
  amountTotal?: number
  amountUsed?: number
  status?: string
  endTime?: string
  nextResetTime?: string
}

interface AnbotStatus {
  connected: boolean
  proxyBase?: string
  user?: AnbotUser
  subscription?: { active?: AnbotSubscription[] }
  payment?: {
    epay?: { enabled?: boolean; methods?: { type?: string; name?: string; minTopup?: number }[] }
    other?: { type?: string; enabled?: boolean }[]
  }
  viewMode?: 'user' | 'developer'
  hideCommercial?: boolean
}

interface AnbotPlan {
  id: number
  title: string
  subtitle?: string
  price: number
  currency: string
  duration?: { unit?: string; value?: number }
  quotaTotal?: number
  quotaReset?: string
  allowBalancePay?: boolean
  methods?: string[]
}

interface AnbotQr { image: string; payload?: string }
interface AnbotPage { url: string; method?: string; fields?: Record<string, string> }

interface AnbotOrder {
  orderId: string
  status: string
  amount?: number
  currency?: string
  expiresAt?: string
  mode: 'qr' | 'page' | string
  qr?: AnbotQr
  page?: AnbotPage
}

interface OrderStatusResult { orderId: string; status: string; subscription?: AnbotSubscription }

const TERMINAL = ['paid', 'failed', 'expired', 'cancelled']
// Paid but the subscription grant has not landed yet: keep polling at a slower
// pace, show the pending-grant notice, and never let the order be cancelled.
const PENDING_GRANT = 'paid_pending_grant'

// Fixed on-screen copy. Upstream diagnostics and error codes are never shown.
const NETWORK_COPY = 'Could not reach the computer. Check that Anbot is open and try again.'
const LOGIN_COPY = 'Sign in failed. Check the username and password.'
const ORDER_COPY = 'Could not place the order. Please try again.'

function Screen({ children }: { children: React.ReactNode }) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  return <View style={{ flex: 1, backgroundColor: p.main, paddingTop: insets.top }}>{children}</View>
}

function Back({ title, onBack }: { title: string; onBack: () => void }) {
  const { p } = useTheme()
  return (
    <View style={styles.backRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Back')} onPress={onBack} hitSlop={8} style={styles.backBtn}>
        <ChevronLeftIcon size={20} color={p.ink2} />
      </Pressable>
      <Text style={[typeScale.rowName, { color: p.ink, flex: 1, textAlign: 'center' }]}>{title}</Text>
      <View style={styles.backBtn} />
    </View>
  )
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  const { p } = useTheme()
  const items = Children.toArray(children).filter(Boolean)
  return (
    <View style={{ marginTop: 16 }}>
      <Text style={[typeScale.caption, { color: p.ink3, paddingHorizontal: 18, marginBottom: 6, fontSize: 11 }]}>{label}</Text>
      <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
        {items.map((child, i) => (
          <View key={i}>
            {i > 0 ? <View style={[styles.divider, { backgroundColor: p.line }]} /> : null}
            {child}
          </View>
        ))}
      </View>
    </View>
  )
}

export function Pay({ navigation }: any) {
  const { p } = useTheme()
  const { call, online } = useTeam()

  const [status, setStatus] = useState<AnbotStatus | null>(null)
  const [plans, setPlans] = useState<AnbotPlan[] | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [showPassword, setShowPassword] = useState(false)
  const [signing, setSigning] = useState(false)
  const [signError, setSignError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<'user' | 'developer'>('user')
  const [hideCommercial, setHideCommercial] = useState(false)

  const [selectedPlan, setSelectedPlan] = useState<AnbotPlan | null>(null)
  const [order, setOrder] = useState<AnbotOrder | null>(null)
  const [orderStatus, setOrderStatus] = useState<OrderStatusResult | null>(null)
  const [placing, setPlacing] = useState(false)
  const [orderError, setOrderError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())

  const orderRef = useRef<string | null>(null)
  const orderStatusRef = useRef<string | null>(null)
  const pollingRef = useRef(false)

  const trackOrder = useCallback((next: AnbotOrder | null) => {
    orderRef.current = next?.orderId ?? null
    orderStatusRef.current = null
    setOrder(next)
    setOrderStatus(null)
  }, [])

  const refreshStatus = useCallback(async () => {
    try {
      const value = await call('anbot/status') as AnbotStatus
      setStatus(value)
      if (value.viewMode === 'developer') setViewMode('developer')
      else if (value.viewMode === 'user') setViewMode('user')
      setHideCommercial(value.hideCommercial === true)
      setLoadError(null)
    } catch {
      setLoadError(NETWORK_COPY)
    }
  }, [call])

  const loadPlans = useCallback(async () => {
    try {
      const value = await call('anbot/plans') as { plans?: AnbotPlan[] }
      setPlans(value.plans ?? [])
    } catch {
      setPlans([])
    }
  }, [call])

  useEffect(() => {
    setLoadingStatus(true)
    void refreshStatus().finally(() => setLoadingStatus(false))
  }, [refreshStatus])

  useEffect(() => {
    if (online && status !== null && status.connected) void loadPlans()
  }, [online, status?.connected, loadPlans])

  // Stop any open order when leaving the screen; closing the panel cancels it on host.
  const cancelActive = useCallback(async (notifyHost = true) => {
    const id = orderRef.current
    const current = orderStatusRef.current
    orderRef.current = null
    orderStatusRef.current = null
    setOrder(null)
    setOrderStatus(null)
    setSelectedPlan(null)
    if (!id) return
    if (notifyHost && current !== 'paid' && current !== 'cancelled' && current !== PENDING_GRANT) {
      try { await call('anbot/order-cancel', { orderId: id }) } catch { /* already settled */ }
    }
  }, [call])

  useEffect(() => {
    const unsub = typeof navigation?.addListener === 'function'
      ? navigation.addListener('blur', () => { void cancelActive(true) })
      : undefined
    return () => { if (typeof unsub === 'function') unsub() }
  }, [navigation, cancelActive])

  // Poll the open order every 3 seconds; a paid-but-grant-pending order polls
  // every 6 seconds. Stop once it reaches a terminal state.
  const pendingGrant = orderStatus?.status === PENDING_GRANT
  useEffect(() => {
    if (!order) return
    if (TERMINAL.includes(orderStatus?.status ?? '')) return
    let alive = true
    const tick = async () => {
      if (pollingRef.current) return
      pollingRef.current = true
      try {
        const st = await call('anbot/order-status', { orderId: order.orderId }) as OrderStatusResult
        if (!alive) return
        orderStatusRef.current = st.status
        setOrderStatus(st)
        if (st.status === 'paid') void refreshStatus()
      } catch { /* keep polling until the order expires */ } finally { pollingRef.current = false }
    }
    const iv = setInterval(tick, pendingGrant ? 6000 : 3000)
    return () => { alive = false; clearInterval(iv) }
  }, [order?.orderId, orderStatus?.status, call, refreshStatus, pendingGrant])

  // Countdown toward the order's expiry.
  useEffect(() => {
    if (!order?.expiresAt) return
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [order?.expiresAt])

  const submitAuth = async () => {
    if (signing) return
    if (username.trim() === '' || password === '') {
      setSignError(t('Enter the username and password'))
      return
    }
    if (authMode === 'signup') {
      if (password !== confirmPassword) { setSignError(t('Passwords do not match.')); return }
      if (username.trim().length < 3 || password.length < 8) {
        setSignError(t('Use at least 3 characters for the username and 8 for the password.'))
        return
      }
    }
    setSigning(true)
    setSignError(null)
    try {
      if (authMode === 'signup') await call('anbot/register', { username: username.trim(), password })
      await call('anbot/sign-in', { username: username.trim(), password })
      setPassword('')
      setConfirmPassword('')
      await refreshStatus()
      void loadPlans()
    } catch {
      setSignError(LOGIN_COPY)
    } finally {
      setSigning(false)
    }
  }

  const changeViewMode = async (next: 'user' | 'developer') => {
    if (viewMode === next) return
    setViewMode(next)
    try { await call('set-prefs', { anbot: { viewMode: next } }) } catch { /* the view still switched locally */ }
  }

  const toggleHideCommercial = async () => {
    const next = !hideCommercial
    setHideCommercial(next)
    if (next) setSelectedPlan(null)
    try { await call('set-prefs', { anbot: { hideCommercial: next } }) } catch { /* local switch is enough for this session */ }
  }

  const signOut = async () => {
    await cancelActive(false)
    try { await call('anbot/sign-out') } catch { /* local reset below either way */ }
    setStatus({ connected: false })
    setPlans(null)
  }

  const placeOrder = async (plan: AnbotPlan) => {
    if (placing) return
    setPlacing(true)
    setOrderError(null)
    try {
      const value = await call('anbot/order', { planId: plan.id, method: 'wxpay' }) as AnbotOrder
      trackOrder(value)
    } catch {
      setOrderError(ORDER_COPY)
    } finally {
      setPlacing(false)
    }
  }

  const refreshOrder = async () => {
    if (!order || pollingRef.current) return
    try {
      const st = await call('anbot/order-status', { orderId: order.orderId }) as OrderStatusResult
      orderStatusRef.current = st.status
      setOrderStatus(st)
      if (st.status === 'paid') void refreshStatus()
    } catch { /* keep the panel as-is */ }
  }

  const copyOrderId = async () => {
    if (!order) return
    await Clipboard.setStringAsync(order.orderId)
    setCopiedId(order.orderId)
    setTimeout(() => setCopiedId(null), 1500)
  }

  const openWeChat = async () => {
    const payload = order?.qr?.payload
    if (!payload) return
    try { await Linking.openURL(payload) } catch { /* WeChat is not installed */ }
  }

  const remaining = (() => {
    if (!order?.expiresAt) return null
    const ms = new Date(order.expiresAt).getTime() - now
    return Math.max(0, Math.floor(ms / 1000))
  })()
  const countdown = remaining === null ? '' : `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`

  const active = status?.subscription?.active ?? []
  const account = status?.user
  const signedIn = status?.connected === true
  const cancelable = orderStatus?.status !== PENDING_GRANT
  const developer = viewMode === 'developer'
  const sub = active[0]
  const totalQuota = sub ? Number(sub.amountTotal ?? 0) : 0
  const usedQuota = sub ? Number(sub.amountUsed ?? 0) : 0
  const quotaLeft = Math.max(0, totalQuota - usedQuota)
  const usedPct = totalQuota > 0 ? Math.min(100, (usedQuota / totalQuota) * 100) : 0
  const activePlan = plans?.find(plan => plan.id === sub?.planId)
  const planName = sub?.planTitle || activePlan?.title || t('Current plan')

  const money = (amount?: number, currency?: string) =>
    amount === undefined ? '—' : `${currency ?? 'CNY'} ${amount.toLocaleString()}`

  return (
    <Screen>
      <Back title={t('Anbot account')} onBack={() => { void cancelActive(true); navigation.goBack() }} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <View style={[styles.modeRow, { backgroundColor: p.tagBg ?? p.hover, borderColor: p.line }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: !developer }}
            onPress={() => void changeViewMode('user')}
            style={[styles.modeBtn, !developer ? { backgroundColor: p.card } : null]}
          >
            <Text style={{ color: !developer ? p.ink : p.ink2, fontSize: 12, fontWeight: '600' }}>{t('User view')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: developer }}
            onPress={() => void changeViewMode('developer')}
            style={[styles.modeBtn, developer ? { backgroundColor: p.card } : null]}
          >
            <Text style={{ color: developer ? p.ink : p.ink2, fontSize: 12, fontWeight: '600' }}>{t('Developer view')}</Text>
          </Pressable>
        </View>
        {!signedIn ? (
          <View style={{ marginTop: 16 }}>
            <View style={styles.authTabs}>
              <Pressable accessibilityRole="button" onPress={() => { setAuthMode('signin'); setSignError(null) }}>
                <Text style={{ color: authMode === 'signin' ? p.ink : p.ink3, fontSize: 13, fontWeight: '600', paddingBottom: 6, borderBottomWidth: 2, borderBottomColor: authMode === 'signin' ? p.accent : 'transparent' }}>{t('Sign in')}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => { setAuthMode('signup'); setSignError(null) }}>
                <Text style={{ color: authMode === 'signup' ? p.ink : p.ink3, fontSize: 13, fontWeight: '600', paddingBottom: 6, borderBottomWidth: 2, borderBottomColor: authMode === 'signup' ? p.accent : 'transparent' }}>{t('Create account')}</Text>
              </Pressable>
            </View>
            <Section label={authMode === 'signin' ? t('Welcome back') : t('Create your account')}>
              {signError ? <Text style={[typeScale.small, { color: p.danger, paddingHorizontal: 16, paddingTop: 10 }]} accessibilityRole="alert">{signError}</Text> : null}
              <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 10 }}>
                <TextInput
                  style={[styles.field, { color: p.ink, borderColor: p.line }]}
                  value={username}
                  onChangeText={setUsername}
                  placeholder={t('Username')}
                  placeholderTextColor={p.ink3}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                />
                <View style={{ gap: 6 }}>
                  <TextInput
                    style={[styles.field, { color: p.ink, borderColor: p.line }]}
                    value={password}
                    onChangeText={setPassword}
                    placeholder={t('Password')}
                    placeholderTextColor={p.ink3}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showPassword}
                    autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                    onSubmitEditing={() => void submitAuth()}
                  />
                  <Pressable accessibilityRole="button" onPress={() => setShowPassword(value => !value)} style={{ alignSelf: 'flex-end' }}>
                    <Text style={{ color: p.ink3, fontSize: 12 }}>{showPassword ? t('Hide password') : t('Show password')}</Text>
                  </Pressable>
                </View>
                {authMode === 'signup' ? (
                  <TextInput
                    style={[styles.field, { color: p.ink, borderColor: p.line }]}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    placeholder={t('Confirm password')}
                    placeholderTextColor={p.ink3}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showPassword}
                    autoComplete="new-password"
                    onSubmitEditing={() => void submitAuth()}
                  />
                ) : null}
                <Text style={[typeScale.caption, { color: p.ink3, lineHeight: 16 }]}>
                  {authMode === 'signin' ? t('Sign in to see your plan, quota, and payment history.') : t('Create an account to claim your first 3M tokens.')}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={signing || username.trim() === '' || password === ''}
                  onPress={() => void submitAuth()}
                  style={[styles.ctaBtn, { backgroundColor: p.accent, opacity: signing || username.trim() === '' || password === '' ? 0.4 : 1 }]}
                >
                  <Text style={{ color: p.accentInk, fontSize: 14, fontWeight: '600' }}>
                    {signing ? (authMode === 'signup' ? t('Creating account…') : t('Connecting…')) : authMode === 'signup' ? t('Create account') : t('Sign in')}
                  </Text>
                </Pressable>
                <Text style={[typeScale.caption, { color: p.ink3, textAlign: 'center' }]}>{t('Your session stays on this computer.')}</Text>
              </View>
            </Section>
          </View>
        ) : (
          <Fragment>
            <View style={[styles.hero, { backgroundColor: p.card, borderColor: p.line }]}>
              <Text style={[typeScale.caption, { color: p.ink2, fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase' }]}>
                {hideCommercial ? t('Active quota') : t('Available quota')}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7, marginTop: 4 }}>
                <Text style={{ color: p.ink, fontSize: 34, fontWeight: '700', letterSpacing: -1 }}>{quotaLeft.toLocaleString()}</Text>
                <Text style={{ color: p.ink2, fontSize: 12 }}>{t('tokens remaining')}</Text>
              </View>
              <View style={[styles.bar, { backgroundColor: p.line }]}>
                <View style={{ width: `${usedPct}%`, height: '100%', backgroundColor: p.accent, borderRadius: 999 }} />
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 6 }}>
                <Text style={[typeScale.small, { color: p.ink2, flex: 1 }]} numberOfLines={1}>{sub ? (hideCommercial ? t('Active quota') : planName) : t('Choose a plan to start')}</Text>
                <Text style={[typeScale.caption, { color: p.ink3 }]}>{sub ? t('{used} used of {total}', { used: usedQuota.toLocaleString(), total: totalQuota.toLocaleString() }) : ''}</Text>
              </View>
            </View>

            <Section label={t('Account')}>
              <View style={styles.row}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[typeScale.settingsRow, { color: p.ink }]} numberOfLines={1}>{account?.displayName || account?.username || '—'}</Text>
                  {!hideCommercial ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>{t('Account balance')}: {money(account?.balance, account?.currency)}</Text> : null}
                </View>
                <Pressable accessibilityRole="button" disabled={signing} onPress={() => void signOut()}>
                  <Text style={{ color: p.ink2, fontSize: 14 }}>{t('Sign out')}</Text>
                </Pressable>
              </View>
              {active.length > 0 ? active.map((s, i) => (
                <View key={s.id ?? i} style={styles.row}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[typeScale.settingsRow, { color: p.ink }]} numberOfLines={1}>{hideCommercial ? t('Active quota') : (s.planTitle ?? t('Current plan'))}</Text>
                    <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]}>
                      {t('Remaining')}: {Math.max(0, (s.amountTotal ?? 0) - (s.amountUsed ?? 0)).toLocaleString()}
                      {s.endTime ? ` · ${new Date(s.endTime).toLocaleDateString()}` : ''}
                    </Text>
                  </View>
                </View>
              )) : null}
            </Section>

            {hideCommercial ? (
              <View style={[styles.hiddenBox, { backgroundColor: p.card, borderColor: p.line }]}>
                <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Commercial information hidden')}</Text>
                <Text style={[typeScale.small, { color: p.ink2, marginTop: 4 }]}>{t('Your balance and quota stay available. Prices, plans, and the payment entry are hidden by the developer.')}</Text>
              </View>
            ) : (
            <Section label={t('Plans')}>
              {orderError ? <Text style={[typeScale.small, { color: p.danger, paddingHorizontal: 16, paddingTop: 10 }]} accessibilityRole="alert">{orderError}</Text> : null}
              {(plans ?? []).map(plan => {
                const wxpay = (plan.methods ?? []).includes('wxpay')
                const selected = selectedPlan?.id === plan.id
                return (
                  <View key={plan.id}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={placing || order !== null}
                      onPress={() => setSelectedPlan(selected ? null : plan)}
                      style={[styles.row, selected ? { backgroundColor: p.hover } : null]}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[typeScale.settingsRow, { color: p.ink }]} numberOfLines={1}>{plan.title}</Text>
                        {plan.subtitle ? <Text style={[typeScale.small, { color: p.ink3, marginTop: 2 }]} numberOfLines={1}>{plan.subtitle}</Text> : null}
                        <Text style={[typeScale.small, { color: p.ink2, marginTop: 2 }]}>
                          {t('Quota')}: {(plan.quotaTotal ?? 0).toLocaleString()}
                          {plan.duration?.unit ? ` · ${t('Valid for {value} {unit}', { value: plan.duration.value ?? '', unit: plan.duration.unit })}` : ''}
                        </Text>
                      </View>
                      <View style={{ flexShrink: 0, alignItems: 'flex-end', gap: 4 }}>
                        <Text style={[typeScale.settingsRow, { color: p.ink }]}>{money(plan.price, plan.currency)}</Text>
                        {wxpay ? <Text style={[typeScale.caption, { color: p.accent }]}>{t('WeChat Pay')}</Text> : null}
                      </View>
                    </Pressable>
                    {selected && order === null ? (
                      <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
                        <Text style={[typeScale.small, { color: p.ink2 }]}>
                          {t('Pay {price}', { price: money(plan.price, plan.currency) })}
                        </Text>
                        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12 }}>
                          <Pressable onPress={() => setSelectedPlan(null)}><Text style={{ color: p.ink2 }}>{t('Cancel')}</Text></Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={placing}
                            onPress={() => void placeOrder(plan)}
                            style={[styles.smallBtn, { backgroundColor: p.accent, opacity: placing ? 0.4 : 1 }]}
                          >
                            <Text style={{ color: p.accentInk, fontSize: 14, fontWeight: '600' }}>{placing ? t('Connecting…') : t('Place order')}</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </View>
                )
              })}
              {(plans ?? []).length === 0 && plans !== null ? <View style={styles.row}><Text style={[typeScale.small, { color: p.ink3 }]}>{t('No plans')}</Text></View> : null}
            </Section>
            )}

            {order && !hideCommercial ? (
              <Section label={t('Payment')}>
                <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={[typeScale.settingsRow, { color: p.ink }]}>{money(order.amount, order.currency)}</Text>
                    <Text style={[typeScale.small, { color: p.ink3 }]}>{order.orderId}</Text>
                  </View>

                  {orderStatus?.status === PENDING_GRANT ? (
                    <Text style={[typeScale.settingsRow, { color: p.accent }]}>{t('Paid. Granting…')}</Text>
                  ) : orderStatus?.status === 'paid' ? (
                    <Text style={[typeScale.settingsRow, { color: p.green }]}>{t('Paid. Thank you!')}</Text>
                  ) : orderStatus?.status === 'failed' ? (
                    <Text style={[typeScale.small, { color: p.danger }]}>{t('Order failed. Please try again.')}</Text>
                  ) : orderStatus?.status === 'expired' || (remaining !== null && remaining === 0) ? (
                    <Text style={[typeScale.small, { color: p.danger }]}>{t('Order expired. Please place a new order.')}</Text>
                  ) : order?.mode === 'qr' && order.qr ? (
                    <View style={{ alignItems: 'center', gap: 10 }}>
                      {order.qr.image ? (
                        <Image source={{ uri: order.qr.image }} style={styles.qr} resizeMode="contain" accessibilityLabel={t('WeChat Pay QR code')} />
                      ) : null}
                      {remaining !== null ? <Text style={[typeScale.small, { color: p.ink3 }]}>{t('Expires in {mm}:{ss}', { mm: countdown.slice(0, 2), ss: countdown.slice(3) })}</Text> : null}
                      {order.qr.payload?.startsWith('weixin://') ? (
                        <Pressable accessibilityRole="button" onPress={() => void openWeChat()} style={[styles.smallBtn, { backgroundColor: p.hover }]}>
                          <Text style={{ color: p.ink, fontSize: 14, fontWeight: '600' }}>{t('Open in WeChat')}</Text>
                        </Pressable>
                      ) : null}
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
                        <Pressable accessibilityRole="button" disabled={pollingRef.current} onPress={() => void refreshOrder()}>
                          <Text style={{ color: p.accent, fontSize: 14 }}>{t('I have paid — refresh')}</Text>
                        </Pressable>
                        {cancelable ? (
                          <Pressable accessibilityRole="button" onPress={() => void cancelActive(true)}>
                            <Text style={{ color: p.ink2, fontSize: 14 }}>{t('Cancel order')}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ) : (
                    // No in-app WebView dependency in this project (mobile/package.json);
                    // the gateway page cannot be submitted inside the app.
                    <View style={{ gap: 8 }}>
                      <Text style={[typeScale.small, { color: p.ink2 }]}>{t('This checkout cannot open inside the app. Please finish the payment on the desktop Anbot.')}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Text selectable style={[typeScale.settingsRow, { color: p.ink, fontFamily: 'monospace', fontWeight: '600' }]}>{order.orderId}</Text>
                        <Pressable accessibilityRole="button" onPress={() => void copyOrderId()} style={[styles.smallBtn, { backgroundColor: p.hover }]}>
                          <Text style={{ color: p.ink, fontSize: 14 }}>{copiedId === order.orderId ? t('Copied') : t('Copy')}</Text>
                        </Pressable>
                      </View>
                      {cancelable ? (
                        <Pressable accessibilityRole="button" onPress={() => void cancelActive(true)}>
                          <Text style={{ color: p.ink2, fontSize: 14 }}>{t('Cancel order')}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  )}
                </View>
              </Section>
            ) : null}

            {developer ? (
              <Section label={t('Developer console')}>
                <View style={[styles.row, { alignItems: 'flex-start' }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Hide commercial information')}</Text>
                    <Text style={[typeScale.small, { color: p.ink3, marginTop: 3, lineHeight: 17 }]}>{t('When enabled, users see quota and usage only — no prices, plans, balance, or payment entry.')}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: hideCommercial }}
                    onPress={() => void toggleHideCommercial()}
                    style={[styles.switch, { backgroundColor: hideCommercial ? p.accent : p.line }]}
                  >
                    <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: p.knob, transform: [{ translateX: hideCommercial ? 16 : 0 }] }} />
                  </Pressable>
                </View>
                {[['API base', `${status?.proxyBase ?? ''}/v1`], ['Public model', 'deepseek-v4.1-flash']].map(([label, value]) => (
                  <View key={label} style={styles.row}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[typeScale.caption, { color: p.ink3 }]}>{t(label)}</Text>
                      <Text selectable numberOfLines={1} style={[typeScale.settingsRow, { color: p.ink, fontFamily: 'monospace', fontSize: 12 }]}>{value}</Text>
                    </View>
                    <Pressable accessibilityRole="button" onPress={async () => { await Clipboard.setStringAsync(value); setCopiedId(label); setTimeout(() => setCopiedId(null), 1500) }} style={[styles.smallBtn, { backgroundColor: p.hover }]}>
                      <Text style={{ color: p.ink, fontSize: 12 }}>{copiedId === label ? t('Copied') : t('Copy')}</Text>
                    </Pressable>
                  </View>
                ))}
                {hideCommercial ? <Text style={[typeScale.caption, { color: p.ink3, paddingHorizontal: 16, paddingVertical: 10 }]}>{t('User preview: commercial details hidden')}</Text> : null}
              </Section>
            ) : null}
          </Fragment>
        )}

        {!signedIn && loadError !== null ? (
          <View style={{ margin: 18, gap: 10 }}>
            <Text style={[typeScale.small, { color: p.danger }]}>{loadError}</Text>
            <Pressable accessibilityRole="button" onPress={() => void refreshStatus()} style={[styles.smallBtn, { backgroundColor: p.accent, alignSelf: 'flex-start' }]}>
              <Text style={{ color: p.accentInk, fontSize: 14, fontWeight: '600' }}>{t('Retry')}</Text>
            </Pressable>
          </View>
        ) : null}
        {loadingStatus && status === null ? (
          <Section label={t('Anbot balance')}><View style={styles.row}><Text style={[typeScale.small, { color: p.ink3 }]}>{t('Connecting…')}</Text></View></Section>
        ) : null}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  backRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8 },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  card: { marginHorizontal: 14, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', ...shadow(1) },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, minHeight: 50, gap: 10 },
  field: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 40, paddingVertical: 6, fontSize: 16 },
  smallBtn: { borderRadius: 10, paddingHorizontal: 12, minHeight: 36, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  ctaBtn: { borderRadius: 10, paddingHorizontal: 16, minHeight: 38, alignItems: 'center', justifyContent: 'center' },
  qr: { width: 220, height: 220, borderRadius: radius.item },
  modeRow: { flexDirection: 'row', alignSelf: 'center', marginTop: 4, marginBottom: 2, padding: 3, borderRadius: radius.row, borderWidth: StyleSheet.hairlineWidth, gap: 2 },
  modeBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: radius.input },
  authTabs: { flexDirection: 'row', gap: 18, paddingHorizontal: 18, marginBottom: 2 },
  hero: { marginHorizontal: 14, marginTop: 16, padding: 18, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, gap: 4, ...shadow(1) },
  bar: { height: 7, borderRadius: 999, overflow: 'hidden', marginTop: 10 },
  hiddenBox: { marginHorizontal: 14, marginTop: 16, padding: 16, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
  switch: { width: 38, height: 22, borderRadius: 999, padding: 3, justifyContent: 'center' },
})
