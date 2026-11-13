import assert from 'node:assert/strict'
import test from 'node:test'
import { MATE_COLORS, MATE_SHAPES } from '@boathouse/protocol'
import { BIRTH_TOTAL_MS, birthMood, birthNext, birthSkip, birthStart, birthWait } from '../renderer/src/components/onboarding/birth'
import { claudeFound, claudeOn, claudeReady, keyOk, phaseMood } from '../renderer/src/components/onboarding/connectLogic'
import { DEFAULT_PICKS, offered, startLabel, startReport, STARTERS, toggle } from '../renderer/src/components/onboarding/starters'

test('birth: plays dot, form, open, hello; waits per stage; settles at hello', () => {
  let s = birthStart(false, false)
  const seen = [s]
  while (birthWait(s) !== null) { s = birthNext(s); seen.push(s) }
  assert.deepEqual(seen, ['dot', 'form', 'open', 'hello'])
  assert.equal(birthNext('hello'), 'hello')
  assert.ok(BIRTH_TOTAL_MS >= 1500 && BIRTH_TOTAL_MS <= 2000)
  assert.deepEqual(['dot', 'form', 'open', 'hello'].map((x) => birthMood(x as never)), ['happy', 'sleepy', 'surprised', 'happy'])
})

test('birth skip: from any stage lands on hello; reduced motion or already seen starts there', () => {
  for (const s of ['dot', 'form', 'open', 'hello'] as const) assert.equal(birthSkip(s), 'hello')
  assert.equal(birthStart(true, false), 'hello')
  assert.equal(birthStart(false, true), 'hello')
  assert.equal(birthWait(birthStart(true, false)), null)
})

test('claude detection: not installed, signed out, expired, signed in', () => {
  const st = (state: 'not_installed' | 'signed_out' | 'expired' | 'signed_in', enabled = false) => ({ state, enabled, prewarm: false })
  assert.equal(claudeFound(st('signed_in')).ok, true)
  assert.match(claudeFound(st('not_installed')).text, /not found/)
  assert.match(claudeFound(st('signed_out')).text, /not signed in/)
  assert.match(claudeFound(st('expired')).text, /expired/)
  assert.equal(claudeFound(null).ok, false)
  assert.deepEqual(claudeReady(st('signed_in')), { ok: true })
  assert.match((claudeReady(st('not_installed')) as { text: string }).text, /could not find Claude Code/)
  assert.match((claudeReady(st('signed_out')) as { text: string }).text, /sign in/)
  assert.equal((claudeReady(null) as { ok: boolean }).ok, false)
  assert.equal(claudeOn(st('signed_in', true)), true)
  assert.equal(claudeOn(st('signed_in', false)), false)
  assert.equal(claudeOn(st('expired', true)), false)
})

test('connect: key minimum is 8 after trim; Pebble mood per phase', () => {
  assert.equal(keyOk('1234567'), false)
  assert.equal(keyOk('  12345678  '), true)
  assert.equal(keyOk('       1234567       '), false)
  assert.deepEqual((['idle', 'connecting', 'connected', 'failed'] as const).map(phaseMood), ['idle', 'thinking', 'happy', 'sad'])
})

test('starters: six distinct valid looks, toggling, labels, only what the server offers', () => {
  assert.equal(STARTERS.length, 6)
  assert.equal(new Set(STARTERS.map((s) => `${s.shape}/${s.color}`)).size, 6)
  for (const s of STARTERS) assert.ok((MATE_SHAPES as readonly string[]).includes(s.shape) && s.color in MATE_COLORS, s.id)
  assert.ok(DEFAULT_PICKS.every((id) => STARTERS.some((s) => s.id === id)))
  assert.deepEqual(toggle(['a'], 'b'), ['a', 'b'])
  assert.deepEqual(toggle(['a', 'b'], 'a'), ['b'])
  assert.deepEqual([0, 1, 3].map(startLabel), ['Start with just Pebble', 'Start with 1 Bot', 'Start with 3 Bots'])
  assert.deepEqual(offered([{ id: 'coding' }, { id: 'nope' }]).map((s) => s.id), ['coding'])
})

test('startReport: per-Bot failures are named, made Bots are kept, failed ids stay picked', () => {
  const ok = startReport([{ id: 'research', ok: true }, { id: 'voice', ok: true }])
  assert.deepEqual([ok.made, ok.failed, ok.message], [['research', 'voice'], [], null])
  const part = startReport([{ id: 'research', ok: true }, { id: 'calendar', ok: false, error: 'boom' }, { id: 'inbox', ok: false }])
  assert.deepEqual(part.made, ['research'])
  assert.deepEqual(part.failed, ['calendar', 'inbox'])
  assert.match(part.message!, /Hex \(boom\), Moss\. Kite is ready\./)
  assert.match(startReport([{ id: 'writing', ok: false }]).message!, /^Could not make Bloom\. Try again/)
})
