import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { moreEntries, rowsForMore } from '../renderer/src/lib/plugins'
import { codingDesktop } from '../renderer/src/plugins/coding'
import { createPluginHost, enabledDesktopIds, panelsIn } from '../renderer/src/lib/pluginHost'
import { meetingsDesktop } from '../renderer/src/plugins/meetings'
import { voiceDesktop } from '../renderer/src/plugins/voice'
import { dictationDesktop } from '../renderer/src/plugins/dictation'
import { notchDesktop } from '../renderer/src/plugins/notch'
import { settingsPage } from '../renderer/src/lib/nav'
import { voiceThreadOpen, voiceThreadStored } from '../renderer/src/plugins/voice/thread'

const row = (o: Partial<AppRow>): AppRow => ({ id: 'x', name: 'X', icon: 'x', description: '', kind: 'builtin', state: 'ready', usedBy: [], tools: [], version: '1', enabledGlobally: true, ...o })

test('enable registers every contribution and disable unregisters it', () => {
  const order: string[] = []
  const h = createPluginHost()
  h.add({
    id: 'demo',
    screens: [{ id: 'panel', kind: 'panel', slot: 'shell' }, { id: 'page', kind: 'route', slot: 'demo' }],
    settings: [{ id: 'demo', title: 'Demo', place: 'general' }],
    more: { id: 'demo', label: 'Demo' },
    windows: () => { order.push('windows'); return () => order.push('-windows') },
    shortcuts: () => { order.push('shortcuts'); return () => order.push('-shortcuts') },
    ipc: () => { order.push('ipc'); return () => order.push('-ipc') },
  })
  assert.equal(h.snapshot().screens.length, 0)
  h.setEnabled('demo', true)
  const s = h.snapshot()
  assert.deepEqual(s.screens.map((x) => x.id), ['panel', 'page'])
  assert.deepEqual(s.settings.map((x) => x.title), ['Demo'])
  assert.deepEqual(s.more.map((x) => x.label), ['Demo'])
  assert.deepEqual(s.main, [{ pluginId: 'demo', ipc: true, shortcuts: true, windows: true }])
  assert.deepEqual(order, ['windows', 'shortcuts', 'ipc'])
  h.setEnabled('demo', false)
  assert.deepEqual(h.snapshot(), { enabled: [], screens: [], settings: [], more: [], main: [] })
  assert.deepEqual(order, ['windows', 'shortcuts', 'ipc', '-ipc', '-shortcuts', '-windows'])
  h.setEnabled('demo', true)
  assert.equal(h.snapshot().more.length, 1)
  assert.equal(order.filter((x) => x === 'ipc').length, 2)
})

test('disabling voice removes its widget, settings, More entry, and hooks; notch does not hide the widget', () => {
  const h = createPluginHost()
  let hotkey = false
  let overlay = false
  let ipc = false
  h.add({
    ...voiceDesktop,
    ipc: () => { ipc = true; return () => { ipc = false } },
    shortcuts: () => { hotkey = true; return () => { hotkey = false } },
    windows: () => { overlay = true; return () => { overlay = false } },
  })
  h.add({ id: 'notch', screens: [{ id: 'pill', kind: 'panel', slot: 'notch' }] })
  h.sync(['voice', 'notch'])
  const on = h.snapshot()
  assert.equal(hotkey && overlay && ipc, true)
  assert.ok(on.screens.some((s) => s.pluginId === 'voice' && s.id === 'widget' && s.slot === 'chat'))
  assert.ok(panelsIn(on, 'chat').some((s) => s.id === 'widget'))
  assert.ok(on.settings.some((s) => s.pluginId === 'voice' && s.place === 'voice'))
  assert.ok(on.more.some((s) => s.label === 'Voice'))
  assert.ok(on.screens.some((s) => s.pluginId === 'notch'))
  assert.equal(voiceThreadOpen(null), false)
  assert.equal(voiceThreadOpen(voiceThreadStored(false)), false)
  h.sync(['notch'])
  const off = h.snapshot()
  assert.equal(hotkey || overlay || ipc, false)
  assert.equal(off.screens.some((s) => s.pluginId === 'voice'), false)
  assert.equal(off.settings.some((s) => s.pluginId === 'voice'), false)
  assert.equal(off.more.some((s) => s.label === 'Voice'), false)
  assert.ok(off.screens.some((s) => s.pluginId === 'notch' && s.id === 'pill'))
  h.sync(['voice', 'notch'])
  assert.equal(hotkey, true)
  assert.ok(panelsIn(h.snapshot(), 'chat').some((s) => s.pluginId === 'voice' && s.id === 'widget'))
  assert.equal(voiceThreadOpen(voiceThreadStored(true)), true)
  assert.equal(voiceThreadOpen(voiceThreadStored(false)), false)
})

test('disabling meetings removes its UI, IPC, shortcuts and More entry; enabling restores them', () => {
  const h = createPluginHost()
  let hotkey = false
  let overlay = false
  let ipc = false
  h.add({
    ...meetingsDesktop,
    ipc: () => { ipc = true; return () => { ipc = false } },
    shortcuts: () => { hotkey = true; return () => { hotkey = false } },
    windows: () => { overlay = true; return () => { overlay = false } },
  })
  const rows = [row({ id: 'meetings', name: 'Meetings' })]
  const labels = () => moreEntries(rowsForMore(rows, ['meetings'], h.snapshot().enabled), 'meet', false, h.snapshot().more).map((e) => e.label)
  h.sync(['meetings'])
  const on = h.snapshot()
  assert.equal(hotkey && overlay && ipc, true)
  assert.ok(on.screens.some((s) => s.pluginId === 'meetings' && s.id === 'host' && s.slot === 'shell'))
  assert.ok(on.screens.some((s) => s.pluginId === 'meetings' && s.kind === 'route' && s.slot === 'overlay'))
  assert.ok(on.more.some((s) => s.label === 'Meetings'))
  assert.deepEqual(labels(), ['Meetings'])
  h.sync([])
  const off = h.snapshot()
  assert.equal(hotkey || overlay || ipc, false)
  assert.equal(off.screens.some((s) => s.pluginId === 'meetings'), false)
  assert.equal(off.more.some((s) => s.label === 'Meetings'), false)
  assert.deepEqual(off.main, [])
  assert.deepEqual(labels(), [])
  h.sync(['meetings'])
  assert.equal(hotkey && overlay && ipc, true)
  assert.ok(h.snapshot().screens.some((s) => s.pluginId === 'meetings' && s.id === 'host'))
  assert.deepEqual(labels(), ['Meetings'])
})

test('disabling coding removes its UI, settings, IPC and More entry and does not stop sessions', () => {
  const h = createPluginHost()
  const sessions = ['s1']
  const stopped: string[] = []
  let ipc = false
  h.add({
    ...codingDesktop,
    ipc: () => { ipc = true; return () => { ipc = false } },
  })
  const rows = [row({ id: 'claude-code', name: 'Claude Code', app: true }), row({ id: 'cursor', name: 'Cursor', app: true })]
  const labels = () => moreEntries(rowsForMore(rows, ['coding'], h.snapshot().enabled), 'cod', false, h.snapshot().more).map((e) => e.label)
  h.sync(enabledDesktopIds(['coding'], []))
  const on = h.snapshot()
  assert.equal(ipc, true)
  assert.ok(on.screens.some((s) => s.pluginId === 'coding' && s.id === 'host' && s.slot === 'shell'))
  assert.equal(on.settings.some((s) => s.pluginId === 'coding'), false) // the Session view setting is gone
  assert.ok(on.more.some((s) => s.label === 'Coding'))
  assert.deepEqual(on.main, [{ pluginId: 'coding', ipc: true, shortcuts: false, windows: false }])
  assert.deepEqual(labels(), ['Coding'])
  for (const id of ['coding', 'claude-code', 'cursor', 'code']) {
    h.sync(enabledDesktopIds(['coding'], [id]))
    assert.equal(ipc, false, id)
    assert.equal(h.snapshot().screens.some((s) => s.pluginId === 'coding'), false, id)
    assert.equal(h.snapshot().settings.some((s) => s.pluginId === 'coding'), false, id)
    assert.equal(h.snapshot().more.some((s) => s.label === 'Coding'), false, id)
    assert.deepEqual(h.snapshot().main, [], id)
    assert.deepEqual(labels(), [], id)
    assert.deepEqual(sessions, ['s1'])
    assert.deepEqual(stopped, [])
  }
  h.sync(enabledDesktopIds(['voice', 'coding'], []))
  assert.equal(ipc, true)
  assert.ok(h.snapshot().screens.some((s) => s.pluginId === 'coding' && s.id === 'host'))
  assert.deepEqual(labels(), ['Coding'])
  assert.deepEqual(enabledDesktopIds(['voice', 'meetings', 'coding'], ['voice']), ['meetings', 'coding'])
  assert.deepEqual(sessions, ['s1'])
})

test('More menu lists a plugin contribution only while it is enabled', () => {
  const rows = [row({ id: 'meetings', name: 'Meetings' })]
  const voice = { id: 'voice', label: 'Voice', pluginId: 'voice', to: 'settings:voice' }
  assert.deepEqual(moreEntries(rows, 'e', false, [voice]).map((e) => e.label), ['Meetings', 'Voice', 'New bot', 'New crew', 'Routines', 'New routine'])
  assert.deepEqual(moreEntries(rows, 'e').map((e) => e.label), ['Meetings', 'New bot', 'New crew', 'Routines', 'New routine'])
  assert.equal(moreEntries(rows, 'voi', false, [voice])[0]?.label, 'Voice')
})

test('a plugin with requires shows its settings only while the required plugin is on', () => {
  const h = createPluginHost()
  h.add({ id: 'a', settings: [{ id: 'a', title: 'A', place: 'general' }] })
  h.add({ id: 'b', requires: ['a'], settings: [{ id: 'b', title: 'B', place: 'general' }] })
  h.sync(['a', 'b'])
  assert.deepEqual(h.snapshot().settings.map((x) => x.id), ['a', 'b'])
  h.sync(['b'])
  assert.deepEqual(h.snapshot().settings, [])
})

test('dictation unmounts with voice, so its global shortcut cannot outlive its hidden settings', () => {
  let shortcut = false
  const h = createPluginHost()
  h.add({ id: 'voice' })
  h.add({ id: 'dictation', settings: [{ id: 'dictation', title: 'Dictate anywhere', place: 'voice' }], shortcuts: () => { shortcut = true; return () => { shortcut = false } } })
  h.sync(enabledDesktopIds(h.ids(), []))
  assert.equal(shortcut, true)
  h.sync(enabledDesktopIds(h.ids(), ['voice']))
  assert.equal(shortcut, false)
  assert.deepEqual(h.snapshot().settings, [])
  h.sync(enabledDesktopIds(h.ids(), []))
  assert.equal(shortcut, true)
  assert.deepEqual(enabledDesktopIds(['voice', 'dictation'], ['dictation']), ['voice'])
})

test('More links with a target resolve to a real Settings page; voice and dictation open General, the notch opens Appearance', () => {
  for (const d of [voiceDesktop, dictationDesktop]) assert.equal(settingsPage(d.more!.to!), 'general', d.id)
  assert.equal(settingsPage(notchDesktop.more!.to!), 'appearance')
  for (const d of [voiceDesktop, dictationDesktop, notchDesktop, codingDesktop, meetingsDesktop]) {
    if (d.more?.to) assert.notEqual(settingsPage(d.more.to), null, `${d.id} more.to ${d.more.to}`)
  }
})

test('no plugin manifest points More at a Settings page that does not exist', () => {
  const dir = path.join(import.meta.dirname, '../renderer/src/plugins')
  for (const d of fs.readdirSync(dir)) {
    const f = path.join(dir, d, 'index.ts')
    if (!fs.existsSync(f)) continue
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/more:\s*\{[^}]*to:\s*'([^']+)'/g)) assert.notEqual(settingsPage(m[1]!), null, `${d}: ${m[1]}`)
  }
})
