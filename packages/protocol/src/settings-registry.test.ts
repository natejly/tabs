import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SETTINGS_REGISTRY, SETTINGS_SURFACES, SURFACES, entriesFor, searchSettings, settingsEntry } from './index.js'

const PAGES = ['general', 'appearance', 'models', 'bots', 'voice', 'memory', 'connections', 'notifications', 'privacy', 'usage', 'advanced/context', 'advanced/loop', 'advanced/computer', 'advanced/engines', 'advanced/voice', 'advanced/server', 'advanced/logs']

test('registry ids are unique, dotted, and name a real Settings page', () => {
  const ids = SETTINGS_REGISTRY.map((x) => x.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const x of SETTINGS_REGISTRY) {
    assert.match(x.id, /^[a-z]+\.[a-z0-9._-]+$/i, x.id)
    assert.ok(PAGES.includes(x.section), `${x.id} -> ${x.section}`)
    assert.equal(x.section, x.target)
    assert.ok(x.platforms.includes('mac'), x.id)
  }
})

test('dev pages hold only dev rows; the surface list matches the protocol', () => {
  for (const s of PAGES.filter((p) => p.startsWith('advanced/'))) for (const x of entriesFor(s)) assert.equal(x.tier, 'dev', x.id)
  assert.ok(entriesFor('advanced/context').length > 5)
  assert.deepEqual(SETTINGS_SURFACES.map(([s]) => s), SURFACES)
})

test('search finds rows by label, keyword and retired name; unknown ids are undefined', () => {
  assert.equal(settingsEntry('general.dev-mode')?.label, 'Dev mode')
  assert.equal(settingsEntry('nope'), undefined)
  assert.equal(searchSettings('tweaker')[0]?.id, 'general.dev-mode')
  assert.equal(searchSettings('wpm')[0]?.id, 'voice.speed')
  assert.ok(searchSettings('providers').some((x) => x.id === 'models.providers'))
  assert.deepEqual(searchSettings('   '), [])
  assert.deepEqual(searchSettings('zzzzqq'), [])
})
