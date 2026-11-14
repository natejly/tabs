import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SETTINGS_REGISTRY, SETTINGS_SURFACES, SURFACES, entriesFor, searchSettings, settingsEntry } from './index.js'

const PAGES = ['general', 'models', 'bots', 'voice', 'memory', 'connections', 'privacy', 'usage', 'advanced/tuning', 'advanced/engines', 'advanced/computer', 'advanced/server', 'advanced/logs']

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
  assert.ok(entriesFor('advanced/tuning').length > 5)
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

test('everyday model rows are Main, Per Bot and Background; backup and spoken-reply models wait for Dev mode', () => {
  const tier = (id: string) => settingsEntry(id)?.tier
  assert.deepEqual(['models.default', 'models.reviewer', 'models.per-bot'].map(tier), ['everyday', 'everyday', 'everyday'])
  assert.deepEqual(['models.fallback', 'voice.model'].map(tier), ['dev', 'dev'])
  assert.equal(settingsEntry('models.reviewer')?.key, 'reviewerModel') // saved values keep working
})
