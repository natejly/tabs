import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SURFACES, autonomyPatch, type Mode } from '@boathouse/protocol'
import { ADVANCED_PAGES, AUTONOMY, VIEWS, autonomyOf, currentSettingsPage, displayedAutonomy, parseConnect, resolvePage, settingsPage, viewTarget, visibleSettingsPages } from '../renderer/src/lib/nav'

test('deep links map to settings pages', () => {
  assert.equal(settingsPage('usage'), 'usage')
  assert.equal(settingsPage('activity'), 'activity')
  assert.equal(settingsPage('settings:system'), 'health')
  assert.equal(settingsPage('settings:computer'), 'computer')
  assert.equal(settingsPage('settings:apps'), 'apps')
  assert.equal(settingsPage(viewTarget('apps')), 'apps')
  assert.equal(settingsPage('settings:plugins'), 'apps')
  assert.equal(settingsPage('settings:nope'), null)
  assert.equal(settingsPage('settings'), null)
  assert.equal(settingsPage('library'), null)
  assert.equal(settingsPage('server'), null)
  assert.equal(settingsPage(viewTarget('routines')), 'routines')
  assert.equal(settingsPage(viewTarget('tasks')), 'routines')
})

test('retired page ids alias to their new home', () => {
  for (const [old, now] of [['plugins', 'apps'], ['providers', 'models'], ['crew', 'limits'], ['server', 'health'], ['computers', 'health'], ['system', 'health'], ['tasks', 'routines'], ['approvals', 'autonomy']] as const) {
    assert.equal(settingsPage(`settings:${old}`), now)
    assert.equal(resolvePage(old), now)
  }
  assert.equal(resolvePage('apps'), 'apps')
  assert.deepEqual([...ADVANCED_PAGES], ['computer', 'context', 'limits', 'loop', 'rawhealth'])
  assert.deepEqual(visibleSettingsPages(false), ['general', 'autonomy', 'appearance', 'apps', 'devices', 'voice', 'routines', 'models', 'usage', 'health', 'memory', 'activity'])
  assert.ok(visibleSettingsPages(true).includes('computer'))
  assert.ok(visibleSettingsPages(true).includes('memory'))
  assert.ok(visibleSettingsPages(true).includes('appearance'))
})

test('autonomy is one mode, or mixed when surfaces disagree', () => {
  const same = Object.fromEntries(SURFACES.map((s) => [s, 'needs-approval'])) as Record<(typeof SURFACES)[number], Mode>
  assert.equal(autonomyOf(same), 'needs-approval')
  assert.equal(autonomyOf({ ...same, host_shell: 'blocked' }), 'mixed')
  assert.deepEqual(AUTONOMY.map((m) => m.id), ['needs-approval', 'auto-review', 'always-allow', 'blocked'])
})

test('inbox is a navigable view', () => {
  assert.ok((VIEWS as readonly string[]).includes('inbox'))
  assert.ok(!(VIEWS as readonly string[]).includes('apps'))
  assert.ok(!(VIEWS as readonly string[]).includes('tasks'))
  assert.ok(!(VIEWS as readonly string[]).includes('routines'))
})

test('displayed level follows the level unless overridden; override shows Custom once switches drift (incl. auto-review)', () => {
  for (const l of ['high', 'balanced', 'careful'] as const) {
    const p = autonomyPatch(l)
    const drift = [{ ...p, assistant: { decide: !p.assistant.decide } }, { ...p, autoReview: { isEnabled: !p.autoReview.isEnabled } }, { ...p, approvalModes: { ...p.approvalModes, host_shell: p.approvalModes.host_shell === 'blocked' ? 'always-allow' : 'blocked' } }] as const
    assert.equal(displayedAutonomy(p), l)
    assert.equal(displayedAutonomy({ ...p, autonomyOverride: true }), l)
    for (const d of drift) {
      assert.equal(displayedAutonomy(d), l) // override off: the level wins
      assert.equal(displayedAutonomy({ ...d, autonomyOverride: true }), 'custom')
    }
  }
})

test('connect links carry an optional (encoded) account id', () => {
  assert.deepEqual(parseConnect('google'), { id: 'google' })
  assert.deepEqual(parseConnect('google:1234'), { id: 'google', account: '1234' })
  assert.deepEqual(parseConnect('google:a%40x.com'), { id: 'google', account: 'a@x.com' })
  assert.deepEqual(parseConnect('google:%E0%A4%A'), { id: 'google', account: '%E0%A4%A' })
  assert.deepEqual(parseConnect('google:'), { id: 'google' })
})

test('Memory and Activity are plain-listed; Dev pages fall back to General', () => {
  const plain = visibleSettingsPages(false)
  assert.ok(plain.includes('memory') && plain.includes('activity') && !plain.includes('computer'))
  assert.equal(currentSettingsPage('activity', plain), 'activity')
  assert.equal(currentSettingsPage('context', plain), 'general')
  assert.equal(currentSettingsPage('nope', plain), 'general')
  assert.equal(visibleSettingsPages(true).filter((p) => p === 'health' || p === 'rawhealth').length, 2)
})

test('iOS Parity.swift page lists mirror nav.ts', () => {
  const file = path.join(import.meta.dirname, '../../../../ios/BoathouseKit/Sources/BoathouseKit/Parity.swift')
  const swift = fs.readFileSync(file, 'utf8')
  const arr = (name: string) => [...new RegExp(`static let ${name} = \\[([^\\]]*)\\]`).exec(swift)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!)
  const fix = 'update ios/BoathouseKit/Sources/BoathouseKit/Parity.swift to match packages/desktop/src/renderer/src/lib/nav.ts'
  assert.deepEqual(arr('desktopPages'), visibleSettingsPages(false), `SettingsPage.desktopPages drifted from visibleSettingsPages(false): ${fix}`)
  assert.deepEqual(arr('devPages'), [...ADVANCED_PAGES], `SettingsPage.devPages drifted from ADVANCED_PAGES: ${fix}`)
  const phone = /case ([\w, ]+)\n/.exec(swift.slice(swift.indexOf('enum SettingsPage')))![1]!.split(',').map((x) => x.trim())
  for (const c of phone) assert.ok(arr('desktopPages').includes(c) || c === 'logins' || c === 'plugins', `phone page "${c}" is neither a desktop page nor phone-only (logins, plugins): ${fix}`)
})
