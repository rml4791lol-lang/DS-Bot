// The relay account: signing in to the OpenAI-compatible relay the app was packaged with,
// keeping the provider's key on the user's behalf, and reading its real quota. Nothing
// here runs unless the app passed ANBOT_RELAY, and a relay is never required to use
// Anbot: without a sign-in every other feature keeps working.
import { checkKey } from './providers.js'

export const RELAY_PROVIDER = 'relay'
export const RELAY_REFS = Object.freeze({
  refresh: 'ANBOT_RELAY_REFRESH',
  username: 'ANBOT_RELAY_USERNAME',
  token: 'ANBOT_RELAY_TOKEN',
})
const REQUEST_TIMEOUT_MS = 15_000

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
const refused = message => Object.assign(new Error(message), { code: 'bot/relay' })

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export function relayOrigin(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  let url
  try { url = new URL(text) } catch { throw invalid('The relay address must be an https:// address') }
  if (url.protocol === 'https:') return url.origin + url.pathname.replace(/\/+$/, '')
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname.toLowerCase())) return url.origin + url.pathname.replace(/\/+$/, '')
  throw invalid('The relay address must be an https:// address, except for a local test server')
}

// The packaged config as it travels: { name, baseUrl, defaultModel }. A missing value
// means no relay; a present but malformed one is refused rather than half used.
export function relayConfig(value) {
  if (value === undefined || value === null || value === '') return undefined
  let body
  try { body = typeof value === 'string' ? JSON.parse(value) : value } catch { throw invalid('The relay configuration is not JSON') }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('The relay configuration is not an object')
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
  if (name === '') throw invalid('The relay configuration needs a name')
  const defaultModel = typeof body.defaultModel === 'string' ? body.defaultModel.trim() : ''
  if (defaultModel === '') throw invalid('The relay configuration needs a default model')
  const baseUrl = relayOrigin(body.baseUrl)
  return { name, baseUrl, defaultModel }
}

export const relayConfigFromEnv = (env = process.env) => relayConfig(env.ANBOT_RELAY)

function cookiePair(text) {
  const [pair] = String(text).split(';')
  return pair?.trim() ?? ''
}

// The HttpOnly cookie is the refresh one; DSH keeps it and this host keeps any other
// cookie only in memory.
function cookiesOf(setCookies) {
  const all = []
  let refresh
  for (const line of setCookies) {
    const pair = cookiePair(line)
    if (pair === '') continue
    all.push(pair)
    if (refresh === undefined && /;\s*httponly\b/i.test(line)) refresh = pair
  }
  return { all, refresh: refresh ?? all[0] }
}

function tokenFrom(body) {
  const data = body?.data !== undefined && body.data !== null ? body.data : body
  const value = typeof data === 'string' ? data : data?.access_token ?? data?.token ?? data?.accessToken
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function install(rt) {
  let config
  try {
    config = relayConfigFromEnv()
  } catch (error) {
    rt.warn?.('anbot: the relay configuration was refused: %s', error?.message ?? error)
    return
  }
  if (config === undefined) return

  const session = {
    access: undefined,
    refresh: undefined,
    user: undefined,
    key: undefined,
    ownedToken: undefined,
    modelReason: undefined,
    setupError: undefined,
  }
  const memoryCookies = new Map()

  const credentials = () => rt.ctx.get?.('credentials')
  const cookieHeader = () => {
    const parts = [session.refresh, ...[...memoryCookies.values()]].filter(value => typeof value === 'string' && value !== '')
    return parts.length === 0 ? undefined : parts.join('; ')
  }
  const keepCookies = (all) => {
    for (const pair of all) {
      const at = pair.indexOf('=')
      if (at > 0) memoryCookies.set(pair.slice(0, at), pair)
    }
  }
  const readStored = async (ref) => {
    try {
      const read = await credentials()?.resolve?.(ref)
      return typeof read?.value === 'string' && read.value !== '' ? read.value : undefined
    } catch { return undefined }
  }
  const writeStored = async (ref, value) => {
    const service = credentials()
    if (service?.set === undefined) throw refused('This DeepSeek Harness cannot keep a relay sign-in')
    await service.set(ref, value)
  }
  const forgetStored = async (refs) => {
    const service = credentials()
    if (service?.unset === undefined) return
    await Promise.all(refs.map(ref => service.unset(ref).catch(() => {})))
  }

  async function loadSession() {
    if (session.refresh !== undefined) return
    session.refresh = await readStored(RELAY_REFS.refresh)
    session.user = await readStored(RELAY_REFS.username)
    const record = await readStored(RELAY_REFS.token)
    if (record !== undefined) {
      try {
        const parsed = JSON.parse(record)
        if (parsed !== null && typeof parsed.id === 'number' && typeof parsed.created === 'boolean') session.ownedToken = parsed
      } catch { /* an unreadable record is no record */ }
    }
  }

  const urlFor = path => `${config.baseUrl}${path}`
  async function request(path, { method = 'GET', body, bearer, cookie = cookieHeader(), signal } = {}) {
    let response
    try {
      response = await fetch(urlFor(path), {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
          ...(cookie === undefined ? {} : { cookie }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw refused('The relay could not be reached')
    }
    let value
    try { value = await response.json() } catch { value = undefined }
    const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
    return { status: response.status, body: value, setCookies }
  }

  async function refreshSession({ clear = true } = {}) {
    if (session.refresh === undefined) throw refused('The relay sign-in expired')
    const answer = await request('/api/user/auth/refresh', { method: 'POST', body: {} })
    if (answer.status !== 200) {
      if (clear) await dropSession()
      throw refused('The relay sign-in expired')
    }
    const cookies = cookiesOf(answer.setCookies)
    if (cookies.refresh !== undefined) {
      session.refresh = cookies.refresh
      await writeStored(RELAY_REFS.refresh, cookies.refresh)
    }
    keepCookies(cookies.all)
    session.access = tokenFrom(answer.body)
    if (session.access === undefined) throw refused('The relay did not start a session')
  }

  async function authed(path, options = {}) {
    if (session.access === undefined && session.refresh !== undefined) await refreshSession()
    let answer = await request(path, { ...options, bearer: session.access })
    if (answer.status === 401) {
      await refreshSession()
      answer = await request(path, { ...options, bearer: session.access })
    }
    if (answer.status === 401) throw refused('The relay sign-in expired')
    return answer
  }

  async function dropSession() {
    session.access = undefined
    session.refresh = undefined
    session.user = undefined
    session.key = undefined
    session.ownedToken = undefined
    memoryCookies.clear()
    await forgetStored([RELAY_REFS.refresh, RELAY_REFS.username, RELAY_REFS.token])
  }

  async function ensureProvider() {
    const view = await rt.providersView()
    if (view?.providers?.some(provider => provider.id === RELAY_PROVIDER)) return
    await rt.addProvider({
      custom: true,
      provider: RELAY_PROVIDER,
      name: config.name,
      baseURL: `${config.baseUrl}/v1`,
      api: 'openai-completions',
      models: [{ id: config.defaultModel }],
      keyRef: true,
    })
  }

  // Checked and started once; the status reports the outcome rather than throwing.
  const setup = (async () => {
    try { await ensureProvider() } catch (error) { session.setupError = error?.message ?? String(error) }
  })()

  async function keyConfigured() {
    try {
      const view = await rt.providersView()
      return view?.providers?.find(provider => provider.id === RELAY_PROVIDER)?.key?.configured === true
    } catch { return false }
  }

  async function modelIds(key) {
    const answer = await request('/v1/models', { bearer: key })
    if (answer.status === 401 || answer.status === 403) {
      throw Object.assign(refused('That token does not work on the relay'), { code: 'relay/token' })
    }
    if (answer.status !== 200) throw refused('The relay model list could not be read')
    const list = answer.body?.data
    if (!Array.isArray(list)) throw refused('The relay model list could not be read')
    return list.map(model => (typeof model === 'string' ? model : model?.id)).filter(id => typeof id === 'string' && id !== '')
  }

  async function self() {
    const answer = await authed('/api/user/self')
    if (answer.status !== 200) throw refused('The relay did not return the account')
    const data = answer.body?.data !== undefined ? answer.body.data : answer.body
    if (data === null || typeof data !== 'object') throw refused('The relay did not return the account')
    session.user = typeof data.username === 'string' ? data.username : session.user
    return data
  }

  async function tokenKey() {
    if (session.key !== undefined) return session.key
    const listed = await authed('/api/token/')
    if (listed.status !== 200) throw refused('The relay token list could not be read')
    const list = Array.isArray(listed.body?.data) ? listed.body.data : Array.isArray(listed.body) ? listed.body : []
    let record = list.find(token => token?.name === 'Anbot')
    let created = false
    if (record === undefined) {
      const made = await authed('/api/token/', { method: 'POST', body: { name: 'Anbot' } })
      if (made.status !== 200) throw refused('The relay did not make a token')
      record = made.body?.data !== undefined ? made.body.data : made.body
      created = true
    }
    const id = record?.id
    if (typeof id === 'number') {
      const direct = typeof record.key === 'string' && record.key.startsWith('sk-') ? record.key : undefined
      if (direct !== undefined) {
        session.key = direct
      } else {
        const answer = await authed(`/api/token/${id}/key`, { method: 'POST', body: {} })
        if (answer.status !== 200) throw refused('The relay did not return a token')
        const value = typeof answer.body?.data === 'string' ? answer.body.data : answer.body?.data?.key ?? answer.body?.key
        if (typeof value !== 'string' || value === '') throw refused('The relay did not return a token')
        session.key = value
      }
      session.ownedToken = { id, created }
    } else {
      throw refused('The relay did not return a token')
    }
    return session.key
  }

  async function syncDefaultModel(ids) {
    const list = ids ?? await modelIds(session.key)
    const ref = `${RELAY_PROVIDER}/${config.defaultModel}`
    if (!list.includes(config.defaultModel)) {
      session.modelReason = 'The default model is not on the relay'
      return false
    }
    session.modelReason = undefined
    rt.state.prefs ??= {}
    if (rt.state.prefs.defaultBotModel !== ref) {
      rt.state.prefs.defaultBotModel = ref
      await rt.save()
    }
    const mainId = rt.state.mainBotIds?.[0]
    const bot = mainId === undefined ? undefined : rt.botOf?.(mainId) ?? rt.state.bots?.[mainId]
    // The first Main Bot opens its chat on a model card until it has a model; the relay
    // fills that card for it. A Bot that already runs on one is left alone.
    if (bot !== undefined && !bot.model) await rt.updateBot(mainId, { model: ref })
    return true
  }

  async function login({ username, password } = {}) {
    await setup
    const user = typeof username === 'string' ? username.trim() : ''
    const secret = typeof password === 'string' ? password : ''
    if (user === '') throw invalid('Enter the account name')
    if (secret === '') throw invalid('Enter the password')
    const answer = await request('/api/user/login', { method: 'POST', body: { username: user, password: secret }, cookie: undefined })
    if (answer.status === 401 || answer.status === 400) throw refused('The account or password is wrong')
    if (answer.status === 403) throw refused('Password sign-in is turned off on the relay')
    if (answer.status !== 200) throw refused('The relay refused the sign-in')
    const cookies = cookiesOf(answer.setCookies)
    if (cookies.refresh === undefined) throw refused('The relay did not start a session')
    session.refresh = cookies.refresh
    session.access = tokenFrom(answer.body)
    keepCookies(cookies.all)
    await self()
    const key = await tokenKey()
    let ids
    try { ids = await modelIds(key) } catch { ids = undefined }
    await rt.setProviderKey(RELAY_PROVIDER, key)
    await writeStored(RELAY_REFS.refresh, session.refresh)
    await writeStored(RELAY_REFS.username, session.user ?? user)
    if (session.ownedToken !== undefined) await writeStored(RELAY_REFS.token, JSON.stringify(session.ownedToken))
    // A model list the relay does not answer now leaves the defaults as they are; the
    // sign-in itself still stands.
    await syncDefaultModel(ids).catch(() => { session.modelReason = 'The relay model list could not be read' })
    return status()
  }

  async function pasteKey({ key } = {}) {
    await setup
    const value = checkKey(key)
    const ids = await modelIds(value)
    await rt.setProviderKey(RELAY_PROVIDER, value)
    session.key = value
    await syncDefaultModel(ids)
    return status()
  }

  async function logout() {
    await setup
    await loadSession()
    if (session.ownedToken?.created === true && session.refresh !== undefined) {
      await authed(`/api/token/${session.ownedToken.id}`, { method: 'DELETE' }).catch(() => {})
    }
    await rt.clearProviderKey(RELAY_PROVIDER).catch(() => {})
    await dropSession()
    return status()
  }

  async function status() {
    await setup
    await loadSession()
    if (session.refresh !== undefined && session.access === undefined) {
      await refreshSession({ clear: rt.readOnly?.() === undefined }).catch(() => {})
    }
    let account
    if (session.refresh !== undefined) {
      try { account = await self() } catch {
        await dropSession()
      }
    }
    const keyed = await keyConfigured()
    let ids
    if (session.key !== undefined) ids = await modelIds(session.key).catch(() => undefined)
    else if (keyed) {
      // A key pasted before a restart is still in DSH's credential store, but this
      // process cannot read its value back; the provider remains usable without it.
      ids = undefined
    }
    const inList = ids === undefined ? undefined : ids.includes(config.defaultModel)
    const loggedIn = session.refresh !== undefined && account !== undefined
    const ready = keyed && inList === true && session.setupError === undefined
    const reason = session.setupError !== undefined ? 'The relay provider could not be set up'
      : !loggedIn && !keyed ? 'Sign in to the relay'
        : inList === false ? 'The default model is not on the relay'
          : ids === undefined && keyed && loggedIn ? 'The relay model list could not be read'
            : undefined
    return {
      configured: true,
      name: config.name,
      registerUrl: `${config.baseUrl}/register`,
      loggedIn,
      username: account?.username ?? (loggedIn ? session.user : undefined) ?? null,
      quota: account?.quota ?? null,
      used: account?.used_quota ?? null,
      unit: account === undefined ? null : 'quota',
      defaultModel: config.defaultModel,
      modelCount: ids === undefined ? null : ids.length,
      keyConfigured: keyed,
      ready,
      ...(reason === undefined ? {} : { reason }),
    }
  }

  Object.assign(rt, {
    relayReady: setup,
    relayStatus: status,
    relayLogin: login,
    relayKey: pasteKey,
    relayLogout: logout,
  })
}
