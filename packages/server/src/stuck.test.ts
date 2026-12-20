import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STUCK, StuckTracker, type RoundCall } from './stuck.js'
import { validateInput } from './tools/validate.js'

const c = (sig: string, o: Partial<RoundCall> = {}): RoundCall => ({ name: sig.split(':')[0]!, sig, poll: false, ...o })

test('repeat ladder: run, note, block, block, halt (streaks count rounds)', () => {
  const t = new StuckTracker()
  const acts: unknown[] = []
  for (let i = 0; i < 5; i++) {
    const p = t.plan([c('read:a')])
    if (p.halt) { acts.push('halt'); break }
    acts.push(p.calls[0]!.block ? 'block' : p.calls[0]!.repeatCheck ? 'check' : 'run')
    if (!p.calls[0]!.block) t.settle('read:a', 'same')
  }
  assert.deepEqual(acts, ['run', 'check', 'block', 'block', 'halt'])
})

test('identical calls inside one round count once', () => {
  const t = new StuckTracker()
  const p = t.plan([c('read:a'), c('read:a'), c('read:a'), c('read:a'), c('read:a'), c('read:a')])
  assert.equal(p.halt, undefined)
  assert.ok(p.calls.every((x) => !x.block && !x.repeatCheck))
})

test('a changed result restarts the streak', () => {
  const t = new StuckTracker()
  for (const r of ['1', '2', '3', '4', '5', '6']) {
    const p = t.plan([c('status:a')])
    assert.equal(p.halt, undefined)
    assert.ok(!p.calls[0]!.block)
    t.settle('status:a', r)
  }
})

test('poll tools are exempt from the repeat ladder', () => {
  const t = new StuckTracker()
  for (let i = 0; i < 12; i++) assert.deepEqual(t.plan([c('job_status:a', { poll: true })]), { calls: [{}] })
})

test('A/B alternation: one note after three cycles, halt if it continues, reset if broken', () => {
  const t = new StuckTracker()
  const out: string[] = []
  for (const s of ['a', 'b', 'a', 'b', 'a', 'b', 'a']) {
    const p = t.plan([c(`${s}:x`)])
    out.push(p.halt ? `halt:${p.halt.kind}` : (p.calls[0]!.note ?? '-'))
    if (p.halt) break
  }
  assert.deepEqual(out, ['-', '-', '-', '-', '-', 'alternate', 'halt:alternate'])
  const u = new StuckTracker()
  for (const s of ['a', 'b', 'a', 'b', 'a', 'b']) u.plan([c(`${s}:x`)])
  assert.equal(u.plan([c('z:x')]).halt, undefined)
  assert.equal(u.plan([c('a:x')]).halt, undefined)
})

test('per-tool cap: note at 40, halt at 60', () => {
  const t = new StuckTracker()
  let noteAt = 0
  let haltAt = 0
  for (let i = 1; i <= 70 && !haltAt; i++) {
    const p = t.plan([c(`memory:${i}`)])
    if (p.halt) haltAt = i
    else if (p.calls[0]!.note === 'per_tool_cap') noteAt = i
  }
  assert.deepEqual([noteAt, haltAt], [STUCK.capNote, STUCK.capHalt])
})

const def = { name: 'save', properties: { path: { type: 'string' }, n: { type: 'integer' }, tags: { type: 'array' } }, required: ['path'] }
test('validateInput: required keys, primitive types, null optionals, lenient number strings', () => {
  assert.equal(validateInput(def, { path: 'a', n: 3, tags: [] }), undefined)
  assert.equal(validateInput(def, { path: 'a', n: '3', tags: null }), undefined)
  assert.equal(validateInput(def, { path: 'a', extra: 1 }), undefined)
  assert.equal(validateInput(def, { content: 'x' }), "Invalid input for save: missing required 'path'; expected {path: string, n?: integer, tags?: array}")
  assert.match(validateInput(def, { path: 5 }) ?? '', /'path' must be string, got number/)
  assert.match(validateInput(def, { path: 'a', n: 1.5 }) ?? '', /'n' must be integer/)
  assert.match(validateInput({ name: 'm', properties: {}, required: [], inputSchema: { properties: { q: { type: 'string' } }, required: ['q'] } }, {}) ?? '', /missing required 'q'/)
})

test('per-tool cap counts rounds, not parallel calls: 12 rounds of 5 distinct reads do not halt', () => {
  const t = new StuckTracker()
  for (let r = 0; r < 12; r++) {
    const p = t.plan([0, 1, 2, 3, 4].map((i) => c(`file_read:${r}-${i}`, { name: 'file_read' } as Partial<RoundCall>)))
    assert.equal(p.halt, undefined, `halted in round ${r + 1}`)
    assert.ok(p.calls.every((x) => !x.note))
  }
  // still capped by rounds
  const u = new StuckTracker()
  let halted: unknown
  for (let r = 0; r < STUCK.capHalt && !halted; r++) halted = u.plan([c(`file_read:${r}`)]).halt
  assert.deepEqual(halted, { kind: 'per_tool_cap', tool: 'file_read' })
})

test('per-tool cap scales with the round limit: one tool used every round of a 200-round run is not halted at 60', () => {
  const t = new StuckTracker()
  let haltAt = 0
  for (let i = 1; i <= 199 && !haltAt; i++) if (t.plan([c(`browser:${i}`)], 200).halt) haltAt = i
  assert.equal(haltAt, 0)
})
