import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SETTINGS_REGISTRY, searchSettings, settingsEntry } from '@boathouse/protocol'
import { SETTINGS_GROUPS, SETTINGS_PAGES, integrationTarget, settingsPage, settingsRow, viewTarget } from '../renderer/src/lib/nav'

test('Integrations and Tools are parts of the Connections page; their old links still land there', () => {
  for (const p of ['integrations', 'tools']) assert.ok(!(SETTINGS_PAGES as readonly string[]).includes(p), p)
  assert.deepEqual([...SETTINGS_GROUPS.find((x) => x.pages.includes('connections'))!.pages], ['connections', 'backends'])
  for (const t of ['settings:integrations', 'settings:tools', 'settings:connections']) assert.equal(settingsPage(t), 'connections', t)
  assert.equal(settingsPage(viewTarget('apps')), 'connections')
})

test('the target forms the server and the recommended list emit open the page, and give the card id', () => {
  for (const [target, id] of [['settings:integrations', null], ['settings:integrations/notion', 'notion'], ['settings:integrations/notion#integrations.list', 'notion'], ['settings:integrations/context7', 'context7']] as const) {
    assert.equal(settingsPage(target), 'connections', target)
    assert.equal(integrationTarget(target), id, target)
  }
  assert.equal(settingsRow('settings:integrations/notion#integrations.list'), 'integrations.list')
})

test('a target that is not a plain catalog id opens nothing and names no card', () => {
  for (const bad of ['settings:integrations/../safety', 'settings:integrations/Notion', 'settings:integrations/a?connect=1', 'settings:integrations/', 'settings:integrations/a/b', 'settings:integrations/-x', 'integrations/notion']) {
    assert.equal(integrationTarget(bad), null, bad)
  }
})

test('one row per job on Connections, and search still knows the old names', () => {
  assert.equal(settingsEntry('integrations.list')!.section, 'connections')
  for (const gone of ['integrations.add-server', 'apps.recommended']) assert.equal(settingsEntry(gone), undefined, gone)
  for (const [q, id] of [['integrations', 'integrations.list'], ['recommended', 'integrations.list'], ['add a custom app', 'apps.add-server'], ['slack', 'integrations.list'], ['connect to another tabs', 'devices.pair-home'], ['load balancing', 'devices.load-balancing']] as const) {
    assert.ok(searchSettings(q).some((x) => x.id === id), `${q} -> ${id}`)
  }
  assert.ok(SETTINGS_REGISTRY.filter((e) => e.id.startsWith('integrations.')).every((e) => e.platforms.join() === 'mac'), 'iOS is INT-8')
})
