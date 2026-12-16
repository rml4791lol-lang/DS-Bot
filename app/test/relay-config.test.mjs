import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Arch } from 'electron-builder'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { beforePack, stageRelayConfig } from '../scripts/before-pack.mjs'
import { parseRelayConfig, readRelayConfig, relayConfigPath, relayEnvValue } from '../src/relay-config.mjs'

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-relay-'))
  try { return dir } finally { /* the caller removes it */ }
}

test('the path is the resources beside the asar when packaged and the app folder in a checkout', () => {
  assert.equal(relayConfigPath({ packaged: true, resourcesPath: '/app/resources', appDir: '/repo/app' }), join('/app/resources', 'relay.config.json'))
  assert.equal(relayConfigPath({ packaged: false, resourcesPath: '/app/resources', appDir: '/repo/app' }), join('/repo/app', 'relay.config.json'))
})

test('a good config is normalized; a missing one is nothing; a bad one is refused', () => {
  assert.deepEqual(parseRelayConfig('{"name":" Relay ","baseUrl":"https://relay.example/","defaultModel":"m1"}'), { name: 'Relay', baseUrl: 'https://relay.example', defaultModel: 'm1' })
  assert.equal(parseRelayConfig('{"name":"Relay","baseUrl":"http://127.0.0.1:8870","defaultModel":"m1"}').baseUrl, 'http://127.0.0.1:8870')
  assert.throws(() => parseRelayConfig('{bad'), /not JSON/)
  assert.throws(() => parseRelayConfig('[]'), /not an object/)
  assert.throws(() => parseRelayConfig('{"baseUrl":"https://relay.example","defaultModel":"m1"}'), /name/)
  assert.throws(() => parseRelayConfig('{"name":"Relay","baseUrl":"https://relay.example"}'), /default model/)
  assert.throws(() => parseRelayConfig('{"name":"Relay","baseUrl":"http://relay.example","defaultModel":"m1"}'), /https/)
  assert.throws(() => parseRelayConfig('{"name":"Relay","baseUrl":"relay.example","defaultModel":"m1"}'), /https/)
  const dir = temp()
  try {
    assert.equal(readRelayConfig({ packaged: false, appDir: dir }), undefined)
    writeFileSync(join(dir, 'relay.config.json'), '{"name":"Relay","baseUrl":"https://relay.example","defaultModel":"m1"}')
    assert.deepEqual(readRelayConfig({ packaged: false, appDir: dir }), { name: 'Relay', baseUrl: 'https://relay.example', defaultModel: 'm1' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the only value the Host sees is ANBOT_RELAY, the normalized JSON', () => {
  const config = { name: 'Relay', baseUrl: 'https://relay.example', defaultModel: 'm1' }
  assert.equal(relayEnvValue(config), JSON.stringify(config))
  assert.equal(relayEnvValue(undefined), undefined)
  const main = readFileSync(new URL('../src/main.mjs', import.meta.url), 'utf8')
  assert.equal(main.match(/ANBOT_RELAY/g)?.length, 1)
  assert.match(main, /const relay = relayEnvFromApp\(\)/)
  assert.match(main, /relay === undefined \? \{\} : \{ ANBOT_RELAY: relay \}/)
})

test('beforePack stages the config; without it nothing is staged and a stale copy is removed', () => {
  const dir = temp()
  try {
    assert.equal(stageRelayConfig({ appDir: dir }), undefined)
    assert.equal(existsSync(join(dir, 'build', 'relay.config.json')), false)
    writeFileSync(join(dir, 'relay.config.json'), '{"name":"Relay","baseUrl":"https://relay.example","defaultModel":"m1"}')
    assert.equal(stageRelayConfig({ appDir: dir }), join(dir, 'build', 'relay.config.json'))
    assert.equal(readFileSync(join(dir, 'build', 'relay.config.json'), 'utf8').includes('relay.example'), true)
    rmSync(join(dir, 'relay.config.json'))
    assert.equal(stageRelayConfig({ appDir: dir }), undefined)
    assert.equal(existsSync(join(dir, 'build', 'relay.config.json')), false)
    writeFileSync(join(dir, 'relay.config.json'), '{"name":"Relay","baseUrl":"http://relay.example","defaultModel":"m1"}')
    assert.throws(() => stageRelayConfig({ appDir: dir }), /https/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('beforePack runs the staging and the packaged resources list it', async () => {
  const dir = temp()
  try {
    writeFileSync(join(dir, 'relay.config.json'), '{"name":"Relay","baseUrl":"https://relay.example","defaultModel":"m1"}')
    const asked = []
    await beforePack(
      { arch: Arch[process.arch], electronPlatformName: process.platform, packager: { projectDir: dir, appDir: dir, appInfo: { version: '0.0.0' } } },
      async request => { asked.push(request) },
      async options => { asked.push(options) },
      ({ appDir }) => { asked.push(stageRelayConfig({ appDir })) },
    )
    assert.equal(asked.length, 2)
    assert.equal(existsSync(join(dir, 'build', 'relay.config.json')), true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
  const yml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
  assert.match(yml, /from: build\/relay\.config\.json\r?\n\s+to: relay\.config\.json/u)
})
