import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SURFACES, autonomyPatch, type Mode } from '@boathouse/protocol'
import { ADVANCED_PAGES, ALIASES, AUTONOMY, SETTINGS_PAGES, VIEWS, autonomyOf, currentSettingsPage, displayedAutonomy, parseConnect, resolvePage, settingsPage, viewTarget, visibleSettingsPages } from '../renderer/src/lib/nav'

test('deep links map to settings pages', () => {
  assert.equal(settingsPage('usage'), 'usage')
  assert.equal(settingsPage('settings:usage'), 'usage')
  assert.equal(settingsPage('settings:voice'), 'voice')
  assert.equal(settingsPage('settings:providers'), 'models')
  assert.equal(settingsPage('settings:routines'), 'bots')
  assert.equal(settingsPage('activity'), 'privacy')
  assert.equal(settingsPage('settings:system'), 'advanced/server')
  assert.equal(settingsPage('settings:computer'), 'advanced/computer')
  assert.equal(settingsPage('settings:apps'), 'connections')
  assert.equal(settingsPage(viewTarget('apps')), 'connections')
  assert.equal(settingsPage('settings:plugins'), 'connections')
  assert.equal(settingsPage('settings:nope'), null)
  assert.equal(settingsPage('settings'), null)
  assert.equal(settingsPage('library'), null)
  assert.equal(settingsPage('server'), null)
  assert.equal(settingsPage(viewTarget('routines')), 'bots')
  assert.equal(settingsPage(viewTarget('tasks')), 'bots')
  assert.equal(settingsPage('settings:advanced/context'), 'advanced/tuning')
})

test('every retired page id aliases to its new home, as a settings: link and as a persisted id', () => {
  const OLD: Record<string, string> = {
    autonomy: 'privacy', approvals: 'privacy', activity: 'privacy',
    apps: 'connections', plugins: 'connections', devices: 'connections',
    providers: 'models', routines: 'bots', tasks: 'bots',
    health: 'advanced/logs', system: 'advanced/server', server: 'advanced/server',
    computer: 'advanced/computer', computers: 'advanced/computer',
    context: 'advanced/tuning', limits: 'advanced/tuning', crew: 'advanced/tuning', 'advanced/context': 'advanced/tuning', 'advanced/loop': 'advanced/tuning',
    appearance: 'general', notifications: 'connections', briefings: 'bots', checkins: 'bots', 'advanced/voice': 'advanced/engines',
    loop: 'advanced/logs', rawhealth: 'advanced/logs',
  }
  assert.deepEqual(OLD, ALIASES)
  for (const [old, now] of Object.entries(OLD)) {
    assert.equal(settingsPage(`settings:${old}`), now, old)
    assert.equal(resolvePage(old), now, old)
    assert.ok((SETTINGS_PAGES as readonly string[]).includes(now), `${old} -> ${now} is a real page`)
  }
  // no alias shadows a live page id
  for (const p of SETTINGS_PAGES) assert.equal(p in ALIASES, false, p)
  // pages that survived keep their own id
  for (const p of ['general', 'models', 'bots', 'voice', 'usage', 'memory']) assert.equal(resolvePage(p), p)
})

test('eight everyday sections, then the five Dev-only pages', () => {
  assert.deepEqual(visibleSettingsPages(false), ['general', 'models', 'bots', 'voice', 'memory', 'connections', 'privacy', 'usage'])
  assert.deepEqual([...ADVANCED_PAGES], ['advanced/tuning', 'advanced/engines', 'advanced/computer', 'advanced/server', 'advanced/logs'])
  assert.deepEqual(visibleSettingsPages(true), [...visibleSettingsPages(false), ...ADVANCED_PAGES])
  assert.ok(visibleSettingsPages(false).includes('memory'), 'Memory stays visible in plain mode')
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

test('Memory is plain-listed; Dev pages fall back to General', () => {
  const plain = visibleSettingsPages(false)
  assert.ok(plain.includes('memory') && !plain.includes('advanced/computer'))
  assert.equal(currentSettingsPage('privacy', plain), 'privacy')
  assert.equal(currentSettingsPage('advanced/context', plain), 'general')
  assert.equal(currentSettingsPage('nope', plain), 'general')
  assert.equal(currentSettingsPage('advanced/logs', visibleSettingsPages(true)), 'advanced/logs')
})

test('iOS Parity.swift page lists mirror nav.ts', () => {
  const file = path.join(import.meta.dirname, '../../../../ios/BoathouseKit/Sources/BoathouseKit/Parity.swift')
  const swift = fs.readFileSync(file, 'utf8')
  const arr = (name: string) => [...new RegExp(`static let ${name} = \\[([^\\]]*)\\]`).exec(swift)![1]!.matchAll(/"([\w/]+)"/g)].map((m) => m[1]!)
  const fix = 'update ios/BoathouseKit/Sources/BoathouseKit/Parity.swift to match packages/desktop/src/renderer/src/lib/nav.ts'
  assert.deepEqual(arr('desktopPages'), visibleSettingsPages(false), `SettingsPage.desktopPages drifted from visibleSettingsPages(false): ${fix}`)
  assert.deepEqual(arr('devPages'), [...ADVANCED_PAGES], `SettingsPage.devPages drifted from ADVANCED_PAGES: ${fix}`)
  const phone = /case ([\w, ]+)\n/.exec(swift.slice(swift.indexOf('enum SettingsPage')))![1]!.split(',').map((x) => x.trim())
  const asDesktop: Record<string, string> = { autonomy: 'privacy' } // the phone's Permissions page is the desktop's Privacy & Approvals
  for (const c of phone) assert.ok(arr('desktopPages').includes(asDesktop[c] ?? c) || c === 'logins' || c === 'plugins', `phone page "${c}" is neither a desktop page nor phone-only (logins, plugins): ${fix}`)
})

test('health links keep working whether the server points at settings:health, settings:general or settings:advanced/logs', () => {
  for (const dev of [false, true]) {
    const listed = visibleSettingsPages(dev)
    assert.equal(currentSettingsPage(settingsPage('settings:general')!, listed), 'general')
    assert.equal(currentSettingsPage(settingsPage('settings:advanced/logs')!, listed), dev ? 'advanced/logs' : 'general')
    assert.equal(currentSettingsPage(settingsPage('settings:health')!, listed), dev ? 'advanced/logs' : 'general')
  }
})

test('every settings: target a plugin, server string or screen emits opens the page that holds it', () => {
  // grep'd from packages/server (health digest, registry), renderer navigate() calls and palette/ctxpanel targets
  const EMITTED: Record<string, { dev: string; plain: string }> = {
    'settings:health': { dev: 'advanced/logs', plain: 'general' }, // findings render on Logs; plain mode keeps the Setup checklist on General
    'settings:plugins': { dev: 'connections', plain: 'connections' },
    'settings:apps': { dev: 'connections', plain: 'connections' },
    'settings:devices': { dev: 'connections', plain: 'connections' },
    'settings:models': { dev: 'models', plain: 'models' },
    'settings:providers': { dev: 'models', plain: 'models' },
    'settings:usage': { dev: 'usage', plain: 'usage' },
    'settings:routines': { dev: 'bots', plain: 'bots' },
    'settings:voice': { dev: 'voice', plain: 'voice' },
    'settings:context': { dev: 'advanced/tuning', plain: 'general' },
    'settings:crew': { dev: 'advanced/tuning', plain: 'general' },
    'settings:computer': { dev: 'advanced/computer', plain: 'general' },
    'settings:advanced/engines': { dev: 'advanced/engines', plain: 'general' },
    'settings:memory': { dev: 'memory', plain: 'memory' },
    'settings:bots': { dev: 'bots', plain: 'bots' },
    'settings:general': { dev: 'general', plain: 'general' },
    'settings:appearance': { dev: 'general', plain: 'general' },
    'settings:notifications': { dev: 'connections', plain: 'connections' },
    'settings:briefings': { dev: 'bots', plain: 'bots' },
    'settings:advanced/voice': { dev: 'advanced/engines', plain: 'general' },
    'settings:connections': { dev: 'connections', plain: 'connections' },
  }
  for (const [t, want] of Object.entries(EMITTED)) {
    const p = settingsPage(t)!
    assert.equal(currentSettingsPage(p, visibleSettingsPages(true)), want.dev, `${t} (Dev)`)
    assert.equal(currentSettingsPage(p, visibleSettingsPages(false)), want.plain, `${t} (plain)`)
  }
})
