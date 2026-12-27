import type { MeetingSetup } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { providerRows, resolveProvider, systemSources } from '../renderer/src/plugins/meetings/lib/captureSlot'
import { clock, MIC_ONLY_NOTE, pillLabel } from '../renderer/src/plugins/meetings/lib/text'
import { makePrefs } from '../renderer/src/plugins/meetings/lib/prefs'

const setup = (over: { sck?: boolean } = {}): MeetingSetup => ({
  transcriber: { ready: true },
  providers: [
    { id: 'sck', label: 'macOS system audio', platforms: ['darwin'], available: over.sck ?? true },
    { id: 'loopback', label: 'Windows loopback', platforms: ['win32'], available: false, reason: 'Not built yet' },
    { id: 'pipewire', label: 'PipeWire', platforms: ['linux'], available: false, reason: 'Not built yet' },
    { id: 'device', label: 'Virtual audio device', available: true },
    { id: 'mic', label: 'Microphone only', available: true },
  ],
  resolved: 'sck',
})
const L = (sck: boolean, deviceChosen: boolean) => ({ sck, deviceChosen })

test('auto: darwin with sck -> sck', () => assert.equal(resolveProvider(setup(), 'auto', L(true, false), 'darwin'), 'sck'))
test('auto: sck unavailable -> device if chosen, else mic', () => {
  assert.equal(resolveProvider(setup({ sck: false }), 'auto', L(true, true), 'darwin'), 'device')
  assert.equal(resolveProvider(setup(), 'auto', L(false, true), 'darwin'), 'device')
  assert.equal(resolveProvider(setup({ sck: false }), 'auto', L(false, false), 'darwin'), 'mic')
})
test('auto: unknown client or no setup -> mic', () => {
  assert.equal(resolveProvider(setup(), 'auto', L(true, true), 'web'), 'mic')
  assert.equal(resolveProvider(null, 'auto', L(true, true), 'darwin'), 'mic')
})
test('auto never picks loopback/pipewire', () => {
  assert.equal(resolveProvider(setup(), 'auto', L(false, false), 'win32'), 'mic')
  assert.equal(resolveProvider(setup(), 'auto', L(false, false), 'linux'), 'mic')
})
test('explicit pick honoured; unavailable explicit pick throws, no fallback', () => {
  assert.equal(resolveProvider(setup(), 'mic', L(true, true), 'darwin'), 'mic')
  assert.equal(resolveProvider(setup(), 'device', L(true, true), 'darwin'), 'device')
  assert.throws(() => resolveProvider(setup({ sck: false }), 'sck', L(true, true), 'darwin'), /not available/)
  assert.throws(() => resolveProvider(setup(), 'device', L(true, false), 'darwin'), /not available/)
  assert.throws(() => resolveProvider(setup(), 'loopback', L(true, true), 'win32'), /Not built yet/)
  assert.throws(() => resolveProvider(setup(), 'sck', L(true, true), 'linux'), /not available/)
})
test('rows grey out unavailable providers with a reason', () => {
  const rows = providerRows(setup(), L(true, false), 'darwin')
  assert.equal(rows.find((r) => r.id === 'loopback')!.available, false)
  assert.equal(rows.find((r) => r.id === 'device')!.reason, 'Pick a system audio device in Settings > Engines & plugins > Meetings (Dev mode)')
  assert.equal(rows.find((r) => r.id === 'mic')!.available, true)
})
test('loopback and pipewire throw when started', async () => {
  await assert.rejects(systemSources.loopback(), /Not built yet/)
  await assert.rejects(systemSources.pipewire(), /Not built yet/)
})
test('mic-only note and pill copy', () => {
  assert.equal(MIC_ONLY_NOTE, 'Recording your microphone only. Others are heard only if your speakers are audible to the mic; use headphones and you will miss them. Set up system audio in Settings > Engines & plugins > Meetings (Dev mode).')
  assert.equal(clock(723_000), '12:03')
  assert.equal(clock(3_725_000), '1:02:05')
  assert.equal(pillLabel(723_000, true), 'Recording 12:03 · Me + Them')
  assert.equal(pillLabel(5000, false), 'Recording 00:05 · Me')
})
test('prefs survive broken storage; suggest defaults on', () => {
  const broken = makePrefs(() => { throw new Error('denied') })
  assert.equal(broken.get('meetings.micDevice'), null)
  broken.set('meetings.micDevice', 'x')
  assert.equal(broken.suggest(), true)
  const m = new Map<string, string>()
  const p = makePrefs(() => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }))
  p.setSuggest(false)
  assert.equal(p.suggest(), false)
  assert.equal(p.consentSeen(), false)
  p.set('meetings.consentSeen', '1')
  assert.equal(p.consentSeen(), true)
})
