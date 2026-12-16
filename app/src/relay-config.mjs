// The relay the app ships with. The file is not in the repository: a build takes a
// copy from the one place the owner keeps it and puts it beside the asar. A missing
// file means a build with no relay, and the app runs exactly as before.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const bad = message => Object.assign(new Error(message), { code: 'relay/config' })

export function relayConfigPath({ packaged = false, resourcesPath = '', appDir = '' } = {}) {
  return packaged ? join(resourcesPath, 'relay.config.json') : join(appDir, 'relay.config.json')
}

export function parseRelayConfig(text) {
  let body
  try { body = JSON.parse(text) } catch { throw bad('The relay configuration is not JSON') }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw bad('The relay configuration is not an object')
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
  if (name === '') throw bad('The relay configuration needs a name')
  const defaultModel = typeof body.defaultModel === 'string' ? body.defaultModel.trim() : ''
  if (defaultModel === '') throw bad('The relay configuration needs a default model')
  const textUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : ''
  let url
  try { url = new URL(textUrl) } catch { throw bad('The relay address must be an https:// address') }
  const loopback = url.protocol === 'http:' && LOOPBACK.has(url.hostname.toLowerCase())
  if (url.protocol !== 'https:' && !loopback) throw bad('The relay address must be an https:// address, except for a local test server')
  return { name, baseUrl: url.origin + url.pathname.replace(/\/+$/, ''), defaultModel }
}

export function readRelayConfig(options = {}) {
  let text
  try { text = readFileSync(relayConfigPath(options), 'utf8') } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    throw error
  }
  return parseRelayConfig(text)
}

// The one value the Host sees: the normalized object as JSON. Nothing else about the relay
// travels in the environment.
export const relayEnvValue = config => (config === undefined ? undefined : JSON.stringify(config))
