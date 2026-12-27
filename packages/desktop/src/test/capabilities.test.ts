import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SETTINGS_PATHS, slotPath, type CapabilitySlot } from '@boathouse/protocol'
import { autoLabel, confirmText, defaultLabel, optionDisabled, optionLabel, providerPill, slotRow, visibleSlots } from '../renderer/src/lib/capabilities'

type P = CapabilitySlot['providers'][number]
const prov = (o: Partial<P>): P => ({ id: 'a', label: 'A', pluginId: 'a', available: true, state: 'available', ...o })
const slot = (o: Partial<CapabilitySlot>): CapabilitySlot => ({ id: 'memory', label: 'Memory', side: 'server', default: 'optmem', global: 'optmem', overrides: {}, providers: [prov({})], ...o })

test('providerPill: platform first, then error, setup, ready', () => {
  assert.equal(providerPill(prov({ available: false, state: 'error' })).label, 'Not on this platform')
  assert.deepEqual(providerPill(prov({ state: 'error' })), { label: 'Error', tone: 'bad' })
  assert.equal(providerPill(prov({ state: 'needs_connection' })).label, 'Needs setup')
  for (const state of ['enabled', 'available'] as const) assert.equal(providerPill(prov({ state })).label, 'Ready')
})

test('optionLabel names the platforms of an unavailable provider; optionDisabled', () => {
  assert.equal(optionLabel(prov({ label: 'Keys' })), 'Keys')
  assert.equal(optionLabel(prov({ label: 'Keys', available: false, platforms: ['darwin', 'web'] })), 'Keys (Mac app, web)')
  assert.equal(optionDisabled(prov({ state: 'needs_connection' })), true)
  assert.equal(optionDisabled(prov({ available: false })), true)
  assert.equal(optionDisabled(prov({})), false)
})

test('autoLabel and defaultLabel', () => {
  const s = slot({ resolved: 'b', providers: [prov({ id: 'a', label: 'A' }), prov({ id: 'b', label: 'B' })] })
  assert.equal(autoLabel(s), 'Auto (B)')
  assert.equal(autoLabel(slot({ reason: 'Not available on this platform' })), 'Auto (Not available on this platform)')
  assert.equal(defaultLabel({ ...s, global: 'a' }), 'Use default (A)')
  assert.equal(defaultLabel({ ...s, global: 'auto' }), 'Use default (B)')
})

test('confirmText: memory and secret storage only, never when unchanged', () => {
  assert.match(confirmText('memory', 'optmem', 'other')!, /^Switch memory to other\? Existing memories stay in optmem/)
  assert.equal(confirmText('memory', 'a', 'a'), undefined)
  assert.match(confirmText('credential-store', 'file', 'keychain')!, /stay sealed with the key in file/)
  assert.equal(confirmText('search', 'a', 'b'), undefined)
})

test('visibleSlots drops empty slots; server first, then native, in SLOT_IDS order', () => {
  const ids = visibleSlots([slot({ id: 'local-exec', side: 'agent' }), slot({ id: 'search' }), slot({ id: 'browser', providers: [] }), slot({ id: 'sandbox' }), slot({ id: 'audio-capture', side: 'client' })]).map((s) => s.id)
  assert.deepEqual(ids, ['sandbox', 'search', 'local-exec', 'audio-capture'])
})

test('Bot computers: messages and the engine link lead to a part of Advanced this computer draws', () => {
  assert.equal(slotPath('sandbox'), SETTINGS_PATHS.advanced)
  const w = globalThis as { window?: unknown }, had = w.window
  try {
    for (const [platform, row] of [['darwin', 'computer.runtime'], ['linux', 'health.checklist'], ['win32', 'health.checklist']] as const) {
      w.window = { desktop: { environment: { platform } } }
      assert.equal(slotRow('sandbox'), row, platform)
    }
  } finally { if (had === undefined) delete w.window; else w.window = had }
})
