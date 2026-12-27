import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SURFACES, autonomyPatch, type Mode } from '@boathouse/protocol'
import { ADVANCED_PAGES, ALIASES, AUTONOMY, SETTINGS_PAGES, VIEWS, autonomyOf, botTabOf, currentSettingsPage, displayedAutonomy, parseConnect, resolvePage, settingsPage, viewTarget, visibleSettingsPages } from '../renderer/src/lib/nav'

test('deep links map to settings pages', () => {
  assert.equal(settingsPage('usage'), 'usage')
  assert.equal(settingsPage('settings:usage'), 'usage')
  assert.equal(settingsPage('settings:voice'), 'voice') // the Voice page is back (parity)
  assert.equal(settingsPage('settings:providers'), null) // retired id, no longer aliased
  assert.equal(settingsPage('activity'), 'safety')
  assert.equal(settingsPage('settings:health'), 'advanced/server')
  assert.equal(settingsPage(viewTarget('apps')), 'connections')
  assert.equal(settingsPage('settings:nope'), null)
  assert.equal(settingsPage('settings'), null)
  assert.equal(settingsPage('library'), null)
  assert.equal(settingsPage('server'), null)
  // routines, tasks, bots and memory belong to a Bot: they open its editor, not a page
  assert.equal(settingsPage(viewTarget('routines')), null)
  for (const t of ['routines', 'tasks', 'settings:bots']) assert.equal(botTabOf(viewTarget(t)), 'routines', t)
  assert.equal(botTabOf('settings:memory'), 'memory')
  assert.equal(botTabOf('bot:spending'), 'general') // the tab was removed
  assert.equal(botTabOf('bot:nope'), null)
  assert.equal(botTabOf('settings:models'), null)
})

test('the retired ids still aliased resolve to their new home; the rest were removed when nothing produced them', () => {
  assert.deepEqual(ALIASES, { activity: 'safety', health: 'advanced/server', keybindings: 'shortcuts', privacy: 'safety', tools: 'connections', integrations: 'connections', 'advanced/computer': 'advanced/engines', 'advanced/logs': 'advanced/server' })
  for (const [old, now] of Object.entries(ALIASES)) {
    assert.equal(settingsPage(`settings:${old}`), now, old)
    assert.equal(resolvePage(old), now, old)
    assert.ok((SETTINGS_PAGES as readonly string[]).includes(now), `${old} -> ${now} is a real page`)
  }
  for (const gone of ['providers', 'routines', 'apps', 'plugins', 'system', 'rawhealth', 'limits']) assert.equal(resolvePage(gone), null, gone)
  // no alias shadows a live page id
  for (const p of SETTINGS_PAGES) assert.equal(p in ALIASES, false, p)
  // pages that survived keep their own id
  for (const p of ['general', 'appearance', 'models', 'shortcuts', 'safety', 'advanced', 'labs', 'about']) assert.equal(resolvePage(p), p)
})

test('the everyday pages, Advanced, Labs and About, then the three Dev-only pages', () => {
  assert.deepEqual(visibleSettingsPages(false), ['general', 'notifications', 'appearance', 'chat', 'browser', 'backends', 'models', 'coding', 'coding/sessions', 'coding/git', 'coding/view', 'usage', 'safety', 'connections', 'shortcuts', 'voice', ...(process.platform === 'darwin' ? ['snapshots'] : []), 'archive', 'data', 'advanced', 'labs', 'about'])
  assert.deepEqual([...ADVANCED_PAGES], ['advanced/tuning', 'advanced/engines', 'advanced/server'])
  assert.deepEqual(visibleSettingsPages(true), [...visibleSettingsPages(false), ...ADVANCED_PAGES])
})

test('autonomy is one mode, or mixed when surfaces disagree', () => {
  const same = Object.fromEntries(SURFACES.map((s) => [s, 'needs-approval'])) as Record<(typeof SURFACES)[number], Mode>
  assert.equal(autonomyOf(same), 'needs-approval')
  assert.equal(autonomyOf({ ...same, host_shell: 'blocked' }), 'mixed')
  assert.deepEqual(AUTONOMY.map((m) => m.id), ['needs-approval', 'auto-review', 'always-allow', 'blocked'])
})

test('there is no inbox view; an old inbox link opens the chat', () => {
  assert.ok(!(VIEWS as readonly string[]).includes('inbox'))
  assert.equal(viewTarget('inbox/approval:x'), 'chat')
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

test('a stored page id from before the five pages still lands; Dev pages fall back to General', () => {
  const plain = visibleSettingsPages(false)
  assert.ok(plain.includes('advanced') && !plain.includes('advanced/server'))
  assert.equal(currentSettingsPage('privacy', plain), 'safety')
  assert.equal(currentSettingsPage('usage', plain), 'usage')
  assert.equal(currentSettingsPage('advanced/context', plain), 'general')
  assert.equal(currentSettingsPage('nope', plain), 'general')
  assert.equal(currentSettingsPage('advanced/logs', plain), 'general')
  assert.equal(currentSettingsPage('advanced/logs', visibleSettingsPages(true)), 'advanced/server')
})

test('iOS Parity.swift page lists mirror nav.ts', () => {
  const file = path.join(import.meta.dirname, '../../../../ios/BoathouseKit/Sources/BoathouseKit/Parity.swift')
  const swift = fs.readFileSync(file, 'utf8')
  const arr = (name: string) => [...new RegExp(`static let ${name} = \\[([^\\]]*)\\]`).exec(swift)![1]!.matchAll(/"([\w/]+)"/g)].map((m) => m[1]!)
  const fix = 'update ios/BoathouseKit/Sources/BoathouseKit/Parity.swift to match packages/desktop/src/renderer/src/lib/nav.ts'
  const desktopOnly = ['notifications', 'appearance', 'chat', 'browser', 'coding', 'coding/sessions', 'coding/git', 'coding/view', 'usage', 'voice', 'snapshots', 'archive', 'data', 'labs', 'about'] // the phone's General page holds its theme, tool-call and Dev mode switches; these pages have no phone screen
  assert.deepEqual(arr('desktopPages'), visibleSettingsPages(false).filter((p) => !desktopOnly.includes(p)), `SettingsPage.desktopPages drifted from visibleSettingsPages(false): ${fix}`)
  assert.deepEqual(arr('devPages'), [...ADVANCED_PAGES], `SettingsPage.devPages drifted from ADVANCED_PAGES: ${fix}`)
  const phone = /case ([\w, ]+)\n/.exec(swift.slice(swift.indexOf('enum SettingsPage')))![1]!.split(',').map((x) => x.trim())
  const asDesktop: Record<string, string> = { autonomy: 'safety' } // the phone's Permissions page is the desktop's Safety
  for (const c of phone) assert.ok(arr('desktopPages').includes(asDesktop[c] ?? c) || c === 'logins' || c === 'plugins', `phone page "${c}" is neither a desktop page nor phone-only (logins, plugins): ${fix}`)
})

test('health links keep working whether the server points at settings:health, settings:general or settings:advanced/logs', () => {
  for (const dev of [false, true]) {
    const listed = visibleSettingsPages(dev)
    assert.equal(currentSettingsPage(settingsPage('settings:general')!, listed), 'general')
    assert.equal(currentSettingsPage(settingsPage('settings:advanced/logs')!, listed), dev ? 'advanced/server' : 'general')
    assert.equal(currentSettingsPage(settingsPage('settings:health')!, listed), dev ? 'advanced/server' : 'general')
  }
})

test('every settings: target a plugin, server string or screen emits opens the page that holds it', () => {
  // grep'd from packages/server (health digest, registry), renderer navigate() calls and palette/ctxpanel targets
  const EMITTED: Record<string, { dev: string; plain: string }> = {
    'settings:health': { dev: 'advanced/server', plain: 'general' }, // findings render on Server & logs; plain mode has no such page and falls back to General
    'settings:models': { dev: 'models', plain: 'models' },
    'settings:usage': { dev: 'usage', plain: 'usage' },
    'settings:voice': { dev: 'voice', plain: 'voice' },
    'settings:shortcuts': { dev: 'shortcuts', plain: 'shortcuts' },
    'settings:advanced/engines': { dev: 'advanced/engines', plain: 'general' },
    'settings:general': { dev: 'general', plain: 'general' },
    'settings:connections': { dev: 'connections', plain: 'connections' },
    'settings:integrations': { dev: 'connections', plain: 'connections' },
    'settings:tools': { dev: 'connections', plain: 'connections' },
    'settings:integrations/notion': { dev: 'connections', plain: 'connections' },
    'settings:advanced/tuning': { dev: 'advanced/tuning', plain: 'general' },
    'settings:privacy': { dev: 'safety', plain: 'safety' },
    'settings:safety': { dev: 'safety', plain: 'safety' },
    'settings:advanced': { dev: 'advanced', plain: 'advanced' },
  }
  for (const [t, want] of Object.entries(EMITTED)) {
    const p = settingsPage(t)!
    assert.equal(currentSettingsPage(p, visibleSettingsPages(true)), want.dev, `${t} (Dev)`)
    assert.equal(currentSettingsPage(p, visibleSettingsPages(false)), want.plain, `${t} (plain)`)
  }
  // memory and bots belong to a Bot: they open its editor, not a page
  for (const t of ['settings:memory', 'settings:bots']) { assert.equal(settingsPage(t), null, t); assert.ok(botTabOf(t), t) }
})

