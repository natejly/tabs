import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SETTINGS_REGISTRY, settingsEntry } from '@boathouse/protocol'
import { SETTINGS_GROUPS, SETTINGS_PAGES, integrationTarget, settingsPage, settingsRow, visibleSettingsPages } from '../renderer/src/lib/nav'

test('Integrations is a Settings page in the Connections group, right after Connections', () => {
  const i = SETTINGS_PAGES.indexOf('integrations')
  assert.equal(SETTINGS_PAGES[i - 1], 'connections')
  assert.ok(visibleSettingsPages(false).includes('integrations'))
  const g = SETTINGS_GROUPS.find((x) => x.pages.includes('integrations'))!
  assert.deepEqual([...g.pages], ['backends', 'connections', 'integrations'])
})

test('the target forms the server and the recommended list emit open the page, and give the card id', () => {
  for (const [target, id] of [['settings:integrations', null], ['settings:integrations/notion', 'notion'], ['settings:integrations/notion#integrations.list', 'notion'], ['settings:integrations/context7', 'context7']] as const) {
    assert.equal(settingsPage(target), 'integrations', target)
    assert.equal(integrationTarget(target), id, target)
  }
  assert.equal(settingsRow('settings:integrations/notion#integrations.list'), 'integrations.list')
})

test('a target that is not a plain catalog id opens nothing and names no card', () => {
  for (const bad of ['settings:integrations/../safety', 'settings:integrations/Notion', 'settings:integrations/a?connect=1', 'settings:integrations/', 'settings:integrations/a/b', 'settings:integrations/-x', 'integrations/notion']) {
    assert.equal(integrationTarget(bad), null, bad)
    assert.notEqual(settingsPage(bad), 'integrations', bad)
  }
})

test('the registry rows are on the page and Settings search finds them by service name', () => {
  assert.equal(settingsEntry('integrations.list')!.section, 'integrations')
  assert.equal(settingsEntry('integrations.add-server')!.section, 'integrations')
  const words = (id: string) => [settingsEntry(id)!.label, ...settingsEntry(id)!.keywords].join(' ').toLowerCase()
  for (const w of ['slack', 'notion', 'linear', 'sentry', 'airtable']) assert.ok(words('integrations.list').includes(w), w)
  assert.ok(!words('apps.list').includes('integrations'), 'the old word moved to the new row')
  assert.ok(SETTINGS_REGISTRY.filter((e) => e.section === 'integrations').every((e) => e.platforms.join() === 'mac'), 'iOS is INT-8')
})
