import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { moreEntries, rowsForMore } from '../renderer/src/lib/plugins'
import { createPluginHost, meetingsDesktop, panelsIn, voiceDesktop, voiceThreadOpen, voiceThreadStored } from '../renderer/src/lib/pluginHost'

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
  assert.ok(on.settings.some((s) => s.pluginId === 'voice' && s.place === 'general'))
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
  const labels = () => moreEntries(rowsForMore(rows, ['meetings'], h.snapshot().enabled), '', false, h.snapshot().more).map((e) => e.label)
  h.sync(['meetings'])
  const on = h.snapshot()
  assert.equal(hotkey && overlay && ipc, true)
  assert.ok(on.screens.some((s) => s.pluginId === 'meetings' && s.id === 'host' && s.slot === 'shell'))
  assert.ok(on.screens.some((s) => s.pluginId === 'meetings' && s.kind === 'route' && s.slot === 'overlay'))
  assert.ok(on.more.some((s) => s.label === 'Meetings'))
  assert.deepEqual(labels(), ['Meetings', 'New bot', 'New crew'])
  h.sync([])
  const off = h.snapshot()
  assert.equal(hotkey || overlay || ipc, false)
  assert.equal(off.screens.some((s) => s.pluginId === 'meetings'), false)
  assert.equal(off.more.some((s) => s.label === 'Meetings'), false)
  assert.deepEqual(off.main, [])
  assert.deepEqual(labels(), ['New bot', 'New crew'])
  h.sync(['meetings'])
  assert.equal(hotkey && overlay && ipc, true)
  assert.ok(h.snapshot().screens.some((s) => s.pluginId === 'meetings' && s.id === 'host'))
  assert.deepEqual(labels(), ['Meetings', 'New bot', 'New crew'])
})

test('More menu lists a plugin contribution only while it is enabled', () => {
  const rows = [row({ id: 'meetings', name: 'Meetings' })]
  const voice = { id: 'voice', label: 'Voice', pluginId: 'voice', to: 'settings:general' }
  assert.deepEqual(moreEntries(rows, '', false, [voice]).map((e) => e.label), ['Meetings', 'Voice', 'New bot', 'New crew'])
  assert.deepEqual(moreEntries(rows).map((e) => e.label), ['Meetings', 'New bot', 'New crew'])
  assert.equal(moreEntries(rows, 'voi', false, [voice])[0]?.label, 'Voice')
})
