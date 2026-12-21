import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sanitize } from '../renderer/src/plugins/inline-complete/engine'
import { answer, rig } from './inlineCompleteFakes'

// No real timer may run: a thrower replaces setTimeout for the whole file.
const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = (() => { throw new Error('real setTimeout used') }) as unknown as typeof setTimeout
test.after(() => { globalThis.setTimeout = realSetTimeout })

const SENT = 'The quick brown fox jumps'

test('debounce: editor 200, composer 250, speed multiplier', async () => {
  const a = rig(); a.type(SENT)
  a.clock.tick(199); assert.equal(a.calls.length, 0)
  a.clock.tick(1); assert.equal(a.calls.length, 1)
  const b = rig({ cfg: { surface: 'composer' } }); b.type(SENT)
  b.clock.tick(249); assert.equal(b.calls.length, 0)
  b.clock.tick(1); assert.equal(b.calls.length, 1)
  const f = rig({ settings: { speed: 'fast' } }); f.type(SENT)
  f.clock.tick(119); assert.equal(f.calls.length, 0)
  f.clock.tick(1); assert.equal(f.calls.length, 1)
  const s = rig({ settings: { speed: 'frugal' } }); s.type(SENT)
  s.clock.tick(399); assert.equal(s.calls.length, 0)
  s.clock.tick(1); assert.equal(s.calls.length, 1)
})

test('"One line" keeps a next-line suggestion: the first non-empty line after the line break', async () => {
  const req = { prefix: 'function f() {', suffix: '', surface: 'editor' as const }
  assert.equal(sanitize('\nreturn 1\nreturn 2', { ...req, maxLines: 1 }), '\nreturn 1')
  assert.equal(sanitize('\n\n  return 1\nreturn 2\nx', { ...req, maxLines: 1 }), '\n  return 1')
  assert.equal(sanitize('\nreturn 1\nreturn 2\nx', { ...req, maxLines: 2 }), '\nreturn 1\nreturn 2')
  assert.equal(sanitize('\n \n', { ...req, maxLines: 1 }), null)
  assert.equal(sanitize('\nreturn 1\nreturn 2', { ...req, surface: 'composer', maxLines: 2 }), '\nreturn 1', 'a composer keeps one extra line at most')
  for (const lines of [1, 2] as const) {
    const r = rig({ settings: { maxLines: lines } }); r.type(SENT); r.clock.tick(200)
    r.calls[0]!.resolve(answer('\nnext line\nthird line')); await r.flush()
    assert.equal(r.engine.ghost()?.text, lines === 1 ? '\nnext line' : '\nnext line\nthird line')
  }
})

test('a pause whose `until` is missing or already passed ends without a reload', async () => {
  for (const until of [undefined, 1]) {
    const r = rig(); r.type(SENT); r.clock.tick(200)
    r.calls[0]!.resolve({ kind: 'paused', paused: 'cap', ...(until ? { until } : {}) }); await r.flush()
    r.type('a'); r.clock.tick(500); assert.equal(r.calls.length, 1, 'paused for now')
    r.clock.tick(61_000); r.type('b'); r.clock.tick(200)
    assert.equal(r.calls.length, 2, 'asks again')
  }
  const off = rig(); off.type(SENT); off.clock.tick(200)
  off.calls[0]!.resolve({ kind: 'paused', paused: 'off' }); await off.flush()
  off.clock.tick(3_600_000); off.type('a'); off.clock.tick(500)
  assert.equal(off.calls.length, 1, '"off" lasts until a reload')
})

test('a change made by code clears the ghost and nothing is asked', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over the lazy dog')); await r.flush()
  assert.ok(r.engine.ghost())
  r.st.text = SENT + ' over'; r.st.caret = r.st.text.length // code inserts what the ghost starts with
  r.engine.external()
  assert.equal(r.engine.ghost(), null)
  assert.equal(r.last()!.g, null)
  r.clock.tick(1000); assert.equal(r.calls.length, 1)
})

test('debounce is 120 after a local answer', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over', 'local:llama', 'fim')); await r.flush()
  r.type('x'); r.clock.tick(119); assert.equal(r.calls.length, 1)
  r.clock.tick(1); assert.equal(r.calls.length, 2)
})

test('a keystroke aborts the in-flight request in the same tick; a stale answer is dropped', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  const first = r.calls[0]!
  assert.equal(first.signal.aborted, false)
  r.type('s')
  assert.equal(first.signal.aborted, true)
  first.resolve(answer(' over'))
  await r.flush()
  assert.equal(r.shown.filter((s) => s.g).length, 0)
})

test('anchor check: the caret moved while the request ran', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.st.caret = 3 // moved without telling the engine
  r.calls[0]!.resolve(answer(' over')); await r.flush()
  assert.equal(r.shown.filter((s) => s.g).length, 0)
})

test('shows a fresh ghost, then reuse trims with no request', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over the lazy dog')); await r.flush()
  assert.deepEqual(r.last(), { g: { pos: SENT.length, text: ' over the lazy dog' }, fresh: true })
  r.type(' ov')
  assert.deepEqual(r.last(), { g: { pos: SENT.length + 3, text: 'er the lazy dog' }, fresh: false })
  r.clock.tick(1000)
  assert.equal(r.calls.length, 1)
  r.type('x') // diverged
  assert.equal(r.last()!.g, null)
  r.clock.tick(200); assert.equal(r.calls.length, 2)
})

test('typing the whole ghost clears it with no request', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' dog')); await r.flush()
  r.type(' dog')
  assert.equal(r.last()!.g, null)
  r.clock.tick(1000); assert.equal(r.calls.length, 1)
})

test('Enter plus the ghost leading newline and indent is reuse', async () => {
  const r = rig(); r.type('- item one'); r.clock.tick(200)
  r.calls[0]!.resolve(answer('\n  - item two')); await r.flush()
  r.type('\n  ') // the editor continued the list with its own indent
  assert.deepEqual(r.last(), { g: { pos: r.st.caret, text: '- item two' }, fresh: false })
  assert.equal(r.calls.length, 1)
})

test('cache hit shows with no debounce; a no-suggestion answer is cached 30 s', async () => {
  const r = rig(); r.set(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over')); await r.flush()
  r.set(SENT + 'x'); r.set(SENT) // back to the same context
  assert.deepEqual(r.last(), { g: { pos: SENT.length, text: ' over' }, fresh: true })
  assert.equal(r.calls.length, 1)
  const n = rig(); n.set(SENT); n.clock.tick(200)
  n.calls[0]!.resolve({ kind: 'none' }); await n.flush()
  n.set(SENT + 'x'); n.set(SENT); n.clock.tick(1000)
  assert.equal(n.calls.length, 1, 'no-suggestion is remembered')
  n.clock.tick(31_000)
  n.set(SENT + 'y'); n.set(SENT); n.clock.tick(200)
  assert.equal(n.calls.length, 2, 'and forgotten after 30 s')
})

test('the cache is keyed on the model and the line count', async () => {
  const r = rig(); r.set(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over')); await r.flush()
  r.settings.model = 'other'
  r.set(SENT + 'x'); r.set(SENT); r.clock.tick(200)
  assert.equal(r.calls.length, 2)
})

test('breaker: 3 failures stop automatic requests for 30 s, 60 s, 5 min; a success resets; manual bypasses', async () => {
  const r = rig()
  const fail = async () => { r.type('a'); r.clock.tick(200); r.calls[r.calls.length - 1]!.resolve({ kind: 'failed', status: 500 }); await r.flush() }
  r.type(SENT)
  await fail(); await fail(); await fail()
  const n = r.calls.length
  r.type('b'); r.clock.tick(5000); assert.equal(r.calls.length, n, 'blocked inside the 30 s window')
  r.clock.tick(25_001)
  r.type('c'); r.clock.tick(200); assert.equal(r.calls.length, n + 1, 'resumes after 30 s')
  r.calls[r.calls.length - 1]!.resolve({ kind: 'failed' }); await r.flush()
  await fail(); await fail() // 3 more: second trip, 60 s
  const m = r.calls.length
  r.clock.tick(59_000); r.type('d'); r.clock.tick(200); assert.equal(r.calls.length, m)
  r.clock.tick(1_001); r.type('e'); r.clock.tick(200); assert.equal(r.calls.length, m + 1)
  // manual trigger asks even while the breaker is open
  r.calls[r.calls.length - 1]!.resolve(answer(' ok')); await r.flush() // success resets
  assert.equal(r.engine.state().failures, 0)
  r.engine.trigger(); assert.equal(r.calls.length, m + 2)
})

test('breaker third step is 5 minutes and manual trigger bypasses an open breaker', async () => {
  const r = rig(); r.type(SENT)
  const fail = async () => { r.type('a'); r.clock.tick(200); r.calls[r.calls.length - 1]!.resolve({ kind: 'failed' }); await r.flush() }
  for (let trip = 0; trip < 3; trip++) {
    for (let i = 0; i < 3; i++) await fail()
    r.clock.tick([30_000, 60_000, 300_000][trip]! + 1)
  }
  for (let i = 0; i < 3; i++) await fail()
  const open = r.engine.state().breakerUntil - r.clock.now()
  assert.ok(open > 290_000 && open <= 300_000, `fourth trip stays at 5 min, was ${open}`)
  const n = r.calls.length
  r.engine.trigger(); assert.equal(r.calls.length, n + 1)
})

test('204 and 429 are not failures; paused surfaces stop automatic requests', async () => {
  const r = rig(); r.type(SENT)
  for (let i = 0; i < 4; i++) { r.type('a'); r.clock.tick(200); r.calls[r.calls.length - 1]!.resolve({ kind: 'none' }); await r.flush() }
  assert.equal(r.engine.state().failures, 0)
  r.type('z'); r.clock.tick(200)
  r.calls[r.calls.length - 1]!.resolve({ kind: 'paused', paused: 'cap', until: r.clock.now() + 60_000 }); await r.flush()
  const n = r.calls.length
  r.type('q'); r.clock.tick(500); assert.equal(r.calls.length, n)
  r.engine.trigger(); assert.equal(r.calls.length, n + 1, 'manual always asks')
  r.calls[r.calls.length - 1]!.resolve({ kind: 'none' }); await r.flush()
  r.clock.tick(61_000); r.type('w'); r.clock.tick(200)
  assert.equal(r.calls.length, n + 2, 'resumes after `until`')
})

test('a slow pause lasts the session', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve({ kind: 'paused', paused: 'slow' }); await r.flush()
  r.clock.tick(3_600_000); r.type('a'); r.clock.tick(500)
  assert.equal(r.calls.length, 1)
})

test('401 counts as a failure', async () => {
  const r = rig(); r.type(SENT)
  for (let i = 0; i < 3; i++) { r.type('a'); r.clock.tick(200); r.calls[r.calls.length - 1]!.resolve({ kind: 'failed', status: 401 }); await r.flush() }
  assert.ok(r.engine.state().breakerUntil > r.clock.now())
})

test('guards: each blocks an automatic request', () => {
  const none = (name: string, setup: (r: ReturnType<typeof rig>) => void, over?: Parameters<typeof rig>[0]) => {
    const r = rig(over); setup(r); r.clock.tick(1000)
    assert.equal(r.calls.length, 0, name)
  }
  none('composing', (r) => { r.st.composing = true; r.type(SENT) })
  none('selection', (r) => { r.st.empty = false; r.type(SENT) })
  none('picker', (r) => { r.st.picker = true; r.type(SENT) })
  none('dictating', (r) => { r.st.dictating = true; r.type(SENT) })
  none('mid-line', (r) => { r.st.text = SENT + ' and more text'; r.st.caret = SENT.length; r.engine.changed() })
  none('blank line start', (r) => r.type('   '))
  none('composer under 12 chars', (r) => r.type('hello'), { cfg: { surface: 'composer' } })
  none('slash line', (r) => r.type('/compactionstuff'), { cfg: { surface: 'coding-composer' } })
  none('secret', (r) => r.type(SENT), { cfg: { secret: () => true } })
  none('off', (r) => r.type(SENT), { settings: { enabled: false } })
})

test('guards allow trailing closers and a long enough composer line', () => {
  const a = rig(); a.st.text = 'call(foo)'; a.st.caret = 8; a.engine.changed(); a.clock.tick(200); assert.equal(a.calls.length, 1)
  const b = rig({ cfg: { surface: 'composer' } }); b.type('twelve chars!'); b.clock.tick(250); assert.equal(b.calls.length, 1)
})

test('composing blocks and compositionend re-allows', () => {
  const r = rig(); r.st.composing = true; r.type(SENT); r.clock.tick(500); assert.equal(r.calls.length, 0)
  r.st.composing = false; r.type('s'); r.clock.tick(200); assert.equal(r.calls.length, 1)
})

test('trigger asks at once, ignores the length rule, but not a mid-line caret', () => {
  const r = rig({ cfg: { surface: 'composer' } }); r.type('hi')
  r.engine.trigger(); assert.equal(r.calls.length, 1)
  const m = rig(); m.st.text = 'abc def'; m.st.caret = 3; m.engine.trigger(); assert.equal(m.calls.length, 0)
})

test('suppress rules', () => {
  const req = { prefix: 'foo bar', suffix: 'baz qux', maxLines: 2 }
  assert.equal(sanitize('', req), null)
  assert.equal(sanitize(' \n ', req), null)
  assert.equal(sanitize('baz', req), null, 'equals the next characters')
  assert.equal(sanitize('bar', req), null, 'equals the last characters before')
  assert.equal(sanitize('a\x1b[31mred\x1b[0m\x07', req), 'ared')
  assert.equal(sanitize('one\ntwo\nthree', req), 'one\ntwo')
  assert.equal(sanitize('<b>x</b>', req), '<b>x</b>', 'never interpreted as HTML')
})

test('dismiss clears the ghost and nothing is asked until the next change', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over')); await r.flush()
  r.engine.dismiss()
  assert.equal(r.last()!.g, null)
  r.clock.tick(2000); assert.equal(r.calls.length, 1)
})

test('announce: only after 600 ms, once, not for a trim', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over the dog')); await r.flush()
  r.clock.tick(599); assert.equal(r.announced.length, 0)
  r.clock.tick(1); assert.equal(r.announced.length, 1)
  r.type(' o'); r.clock.tick(2000); assert.equal(r.announced.length, 1)
  const q = rig({ settings: { announce: false } }); q.type(SENT); q.clock.tick(200)
  q.calls[0]!.resolve(answer(' over')); await q.flush(); q.clock.tick(2000)
  assert.equal(q.announced.length, 0)
})

test('accepted keeps the rest with no request; dispose aborts', async () => {
  const r = rig(); r.type(SENT); r.clock.tick(200)
  r.calls[0]!.resolve(answer(' over the dog')); await r.flush()
  r.st.text += ' over'; r.st.caret = r.st.text.length
  r.engine.accepted({ pos: r.st.caret, text: ' the dog' })
  assert.deepEqual(r.engine.ghost(), { pos: r.st.caret, text: ' the dog' })
  r.clock.tick(2000); assert.equal(r.calls.length, 1)
  r.type('x'); r.clock.tick(200)
  const c = r.calls[r.calls.length - 1]!
  r.engine.dispose(); assert.equal(c.signal.aborted, true)
})
