import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { moreEntries, rowsForMore } from '../renderer/src/lib/plugins'
import { codingDesktop } from '../renderer/src/plugins/coding'
import { createPluginHost, enabledDesktopIds, panelsIn } from '../renderer/src/lib/pluginHost'
import { meetingsDesktop } from '../renderer/src/plugins/meetings'
import { settingsPage } from '../renderer/src/lib/nav'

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
  assert.deepEqual(h.snapshot(), { enabled: [], screens: [], settings: [], more: [], fields: [], main: [] })
  assert.deepEqual(order, ['windows', 'shortcuts', 'ipc', '-ipc', '-shortcuts', '-windows'])
  h.setEnabled('demo', true)
  assert.equal(h.snapshot().more.length, 1)
  assert.equal(order.filter((x) => x === 'ipc').length, 2)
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
  const rows = [row({ id: 'claude-code', name: 'Claude Code', app: true })]
  const labels = () => moreEntries(rowsForMore(rows, ['coding'], h.snapshot().enabled), 'cod', false, h.snapshot().more).map((e) => e.label)
  h.sync(enabledDesktopIds(['coding'], []))
  const on = h.snapshot()
  assert.equal(ipc, true)
  assert.ok(on.screens.some((s) => s.pluginId === 'coding' && s.id === 'host' && s.slot === 'shell'))
  assert.equal(on.settings.some((s) => s.pluginId === 'coding'), false) // the Session view setting is gone
  assert.ok(on.more.some((s) => s.label === 'Coding'))
  assert.deepEqual(on.main, [{ pluginId: 'coding', ipc: true, shortcuts: false, windows: false }])
  assert.deepEqual(labels(), ['Coding'])
  for (const id of ['claude-code', 'code']) {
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
  h.sync(enabledDesktopIds(['meetings', 'coding'], []))
  assert.equal(ipc, true)
  assert.ok(h.snapshot().screens.some((s) => s.pluginId === 'coding' && s.id === 'host'))
  assert.deepEqual(labels(), ['Coding'])
  assert.deepEqual(enabledDesktopIds(['meetings', 'coding'], ['meetings']), ['coding'])
  assert.deepEqual(enabledDesktopIds(['meetings', 'coding'], ['notch']), ['meetings', 'coding'], 'a stale disabledPlugins entry for the cut notch plugin is ignored')
  assert.deepEqual(sessions, ['s1'])
})

test('More menu lists a plugin contribution only while it is enabled', () => {
  const rows = [row({ id: 'meetings', name: 'Meetings' })]
  const shortcuts = { id: 'shortcuts', label: 'Quick keys', pluginId: 'shortcuts', to: 'settings:shortcuts' }
  assert.deepEqual(moreEntries(rows, 'e', false, [shortcuts]).map((e) => e.label), ['Meetings', 'Quick keys', 'New bot', 'New crew', 'Routines', 'New routine'])
  assert.deepEqual(moreEntries(rows, 'e').map((e) => e.label), ['Meetings', 'New bot', 'New crew', 'Routines', 'New routine'])
  assert.equal(moreEntries(rows, 'quick', false, [shortcuts])[0]?.label, 'Quick keys')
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

test('More links with a target resolve to a real Settings page', () => {
  for (const d of [codingDesktop, meetingsDesktop]) {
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

test('a hook that throws leaves the plugin recorded, keeps the earlier stops, and does not stop the next plugin from syncing', () => {
  const order: string[] = []
  const h = createPluginHost()
  const log = console.error
  console.error = () => {}
  try {
    h.add({ id: 'a', windows: () => { order.push('a-windows'); return () => order.push('-a-windows') }, shortcuts: () => { throw new Error('boom') }, ipc: () => { order.push('a-ipc'); return () => order.push('-a-ipc') } })
    h.add({ id: 'b', windows: () => { order.push('b-windows'); return () => order.push('-b-windows') } })
    assert.doesNotThrow(() => h.sync(['a', 'b']))
    assert.deepEqual(h.snapshot().enabled.sort(), ['a', 'b'], 'both are enabled')
    assert.deepEqual(order, ['a-windows', 'a-ipc', 'b-windows'], 'the hook after the throwing one still ran')
    h.sync(['b']) // a is released: its stops run, so a later sync cannot register a second window
    assert.deepEqual(order.slice(3), ['-a-ipc', '-a-windows'])
    h.sync(['a', 'b'])
    assert.equal(order.filter((x) => x === 'a-windows').length, 2, 'one window per enable, never two at once')
    h.add({ id: 'c', windows: () => () => { throw new Error('stop boom') }, ipc: () => () => { order.push('-c-ipc') } })
    h.setEnabled('c', true)
    assert.doesNotThrow(() => h.setEnabled('c', false))
    assert.equal(order.includes('-c-ipc'), true, 'a stop that throws does not skip the others')
  } finally { console.error = log }
})
