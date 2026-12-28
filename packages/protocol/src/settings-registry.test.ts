import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REMOVED_SETTINGS, SETTINGS_REGISTRY, searchRemoved, SETTINGS_SURFACES, SURFACES, entriesFor, searchSettings, settingsEntry } from './index.js'

const PAGES = ['general', 'notifications', 'appearance', 'chat', 'browser', 'backends', 'models', 'coding', 'coding/sessions', 'coding/git', 'coding/view', 'usage', 'safety', 'connections', 'shortcuts', 'voice', 'snapshots', 'archive', 'data', 'advanced', 'labs', 'about', 'advanced/tuning', 'advanced/engines', 'advanced/server']
const BOT_TABS = ['bot/model', 'bot/permissions', 'bot/memory', 'bot/routines', 'bot/computer']

test('registry ids are unique, dotted, and name a real Settings page', () => {
  const ids = SETTINGS_REGISTRY.map((x) => x.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const x of SETTINGS_REGISTRY) {
    assert.match(x.id, /^[a-z]+\.[a-z0-9._-]+$/i, x.id)
    assert.ok(PAGES.includes(x.section) || BOT_TABS.includes(x.section), `${x.id} -> ${x.section}`)
    assert.equal(x.section, x.target)
    assert.ok(x.platforms.includes('mac'), x.id)
  }
})

test('dev pages hold only dev rows; the surface list matches the protocol', () => {
  for (const s of PAGES.filter((p) => p.startsWith('advanced/') )) for (const x of entriesFor(s)) assert.equal(x.tier, 'dev', x.id)
  assert.ok(entriesFor('advanced/tuning').length > 5)
  assert.deepEqual(SETTINGS_SURFACES.map(([s]) => s), SURFACES)
})

test('search finds rows by label, keyword and retired name; unknown ids are undefined', () => {
  assert.equal(settingsEntry('general.dev-mode')?.label, 'Dev mode')
  assert.equal(settingsEntry('nope'), undefined)
  assert.equal(searchSettings('tweaker')[0]?.id, 'general.dev-mode')
  assert.equal(searchSettings('open voice shortcut')[0]?.id, 'shortcuts.quick')
  assert.ok(searchSettings('providers').some((x) => x.id === 'models.providers'))
  assert.ok(searchSettings('refresh models').some((x) => x.id === 'models.claude-plan'))
  assert.deepEqual(searchSettings('   '), [])
  assert.deepEqual(searchSettings('zzzzqq'), [])
})

test('everyday model rows are Default, the Bot\'s own model and Background; backup and spoken-reply models are gone', () => {
  const tier = (id: string) => settingsEntry(id)?.tier
  assert.deepEqual(['models.default', 'models.reviewer', 'models.per-bot'].map(tier), ['everyday', 'everyday', 'everyday'])
  assert.equal(settingsEntry('models.per-bot')?.section, 'bot/model')
  assert.deepEqual(['models.fallback', 'voice.model'].map(tier), [undefined, undefined]) // removed rows
  assert.equal(settingsEntry('models.reviewer')?.key, 'reviewerModel') // saved values keep working
})

test('the five pages: moved rows point at the Bot, merged rows are found under the surviving row', () => {
  for (const id of ['routines.list', 'insight.jobs', 'routines.recovery']) assert.equal(settingsEntry(id)?.section, 'bot/routines', id)
  assert.equal(settingsEntry('routines.proactive')?.section, 'general') // one switch for every Bot
  for (const id of ['memory.search', 'memory.import', 'memory.this-bot', 'memory.shared', 'memory.corrections']) assert.equal(settingsEntry(id)?.section, 'bot/memory', id)
  for (const id of ['autonomy.standing', 'autonomy.skip-permissions', 'apps.used-by']) assert.equal(settingsEntry(id)?.section, 'bot/permissions', id)
  // the merged rows are gone as rows but their names still find the row they went into
  for (const [q, into] of [['logins', 'general.browser-shared'], ['phone notifications', 'general.notifications'], ['briefings', 'apps.view.meetings'], ['pair a phone', 'devices.paired'], ['spend by model', 'usage.details'], ['check every', 'routines.proactive'], ['search destination', 'general.search-engine']] as const) {
    assert.equal(settingsEntry(q.replace(/ /g, '-')), undefined)
    assert.ok(searchSettings(q).some((x) => x.id === into), `${q} -> ${into}`)
  }
  for (const id of ['general.logins', 'usage.range', 'apps.notify', 'voice.dictate-ax', 'activity.bot-messages', 'memory.bot']) assert.equal(settingsEntry(id), undefined, id)
})

test('removed settings are not rows, but search says where they went', () => {
  for (const id of ['appearance.corner-radius', 'appearance.avatar', 'models.fallback', 'voice.model', 'autonomy.waiting', 'routines.proactive-schema', 'general.notch', 'limits.max-steps', 'limits.bot-hourly', 'coding.working-section', 'usage.cap-total', 'usage.cap-per-bot', 'usage.hard-stop', 'usage.cap-provider', 'usage.cap-feature']) assert.equal(settingsEntry(id), undefined, id)
  for (const q of ['daily limit', 'budget', 'spending']) assert.match(searchRemoved(q)[0]!.where, /never stop because of money/, q)
  assert.equal(searchRemoved('radius')[0]?.where, 'Removed: one fixed look')
  assert.ok(searchRemoved('backup model').length > 0)
  assert.equal(searchRemoved('notch')[0]?.where.startsWith('Removed: the notch pill was cut'), true)
  assert.deepEqual(searchRemoved('zzzzqq'), [])
  assert.deepEqual(searchRemoved('grok'), []) // Grok is a coding engine now: a search finds its rows, not the removed-agents note
  assert.ok(searchSettings('grok').some((x) => x.id === 'models.grok') && searchSettings('grok').some((x) => x.id === 'models.coding-engine'))
  assert.ok(searchSettings('coding model').some((x) => x.id === 'models.per-bot-coding-model'))
  assert.ok(searchRemoved('opencode').length > 0)
  assert.ok(REMOVED_SETTINGS.length >= 10)
  // 145 rows survived the cuts (185 before, minus 20 removed and 21 merged); the OpenCode engine, model-page and per-provider rows since then make 150, and two more since: Get started (#961) and browser site permissions (#931)
  assert.equal(SETTINGS_REGISTRY.length, 365) // + automatic retries, the screen agent (Labs), Library backup, backup and sync, the phone's setup, quiet hours, the browser import, a Bot's browser, new Bots, the coding session theme, pages agents open, the default coding permissions, outside agents, the handoff history cap, old tool calls, the suggested next prompt, memories from another assistant, letting other computers use this server and pairing them; minus the five spending limits; plus 16 rows that were on screen but not in the list (search could not find them)
  assert.equal(SETTINGS_REGISTRY.filter((x) => x.tier !== 'dev' && !x.section.startsWith('bot/') && !x.section.startsWith('advanced/')).length, 304)
})
