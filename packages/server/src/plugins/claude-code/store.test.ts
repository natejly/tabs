import { DEFAULT_CODE_PERMISSIONS } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { mem, memoryLevel } from './memory.js'
import { termRead, termSource } from './term.js'
import { addEvent, config, DEFAULT_CONFIG, events, fallback, originOf, pub, saveConfig, sessions, syncCard, type Rec } from './store.js'

const rec = (agentId: string, over: Partial<Rec> = {}): Rec => ({
  id: 's1', agentId, repoId: 'r1', cwd: '/tmp/x', title: 'Add route', prompt: 'p', source: 'user', state: 'running', live: true,
  files: ['a.ts', 'b.ts'], costUsd: 0.5, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, step: 'Thinking', ...over,
})
const mk = () => makeCtx(new FakeClaude([]))

test('config defaults and round trip', () => {
  const { ctx, cleanup } = mk()
  try {
    assert.deepEqual(config(ctx), { ...DEFAULT_CONFIG, permissions: DEFAULT_CODE_PERMISSIONS })
    assert.equal(config(ctx).auth, 'cli')
    assert.equal('maxConcurrent' in config(ctx) || 'minMemoryPct' in config(ctx), false)
    saveConfig(ctx, { ...DEFAULT_CONFIG, auth: 'apiKey', repos: [{ id: 'r1', path: '/x', label: 'X', base: 'origin/build' }] })
    assert.equal(config(ctx).auth, 'apiKey')
    assert.equal(config(ctx).repos[0]!.label, 'X')
    assert.deepEqual(config(ctx).permissions, DEFAULT_CODE_PERMISSIONS)
    saveConfig(ctx, { ...DEFAULT_CONFIG, permissions: { mode: 'auto' } as never })
    assert.deepEqual(config(ctx).permissions, { ...DEFAULT_CODE_PERMISSIONS, mode: 'auto' })
  } finally { cleanup() }
})

test('missing origin reads as agent; an explicit user origin is kept', () => {
  const { ctx, cleanup } = mk()
  try {
    const s = rec(ctx.agents.ensureMain().id)
    delete (s as { origin?: string }).origin
    sessions(ctx).put(s)
    assert.equal(originOf(sessions(ctx).get('s1')!), 'agent')
    assert.equal(pub(sessions(ctx).get('s1')!).origin, 'agent')
    sessions(ctx).put({ ...sessions(ctx).get('s1')!, origin: 'user' })
    assert.equal(pub(sessions(ctx).get('s1')!).origin, 'user')
  } finally { cleanup() }
})

test('fallback shape and cap', () => {
  assert.equal(fallback(rec('a')), 'Coding "Add route" · running · Thinking · 2 files · $0.50')
  assert.equal(fallback(rec('a', { title: 'x'.repeat(2000) })).length, 600)
  const f = fallback(rec('a', { branch: 'cc/route', phase: 'ready', result: { at: 1, message: 'Added the  route\nand a test' } }), 'api')
  assert.match(f, /^Coding "Add route" · api · cc\/route · ready · /)
  assert.match(f, /Added the route and a test$/)
})

test('syncCard posts once then updates in place', () => {
  const { ctx, cleanup } = mk()
  try {
    const a = ctx.agents.ensureMain()
    const s = rec(a.id)
    sessions(ctx).put(s)
    syncCard(ctx, s)
    assert.ok(s.cardId)
    const id = s.cardId!
    s.state = 'idle'; s.live = false
    syncCard(ctx, s)
    assert.equal(s.cardId, id)
    const e = ctx.tx.get(id)!
    assert.equal(e.body.kind, 'widget')
    assert.equal((e.body as { state: string }).state, 'done')
    assert.equal(sessions(ctx).get('s1')!.cardId, id)
    s.state = 'failed'
    syncCard(ctx, s)
    assert.equal((ctx.tx.get(id)!.body as { state: string }).state, 'failed')
  } finally { cleanup() }
})

test('events page with after and sequence per session', () => {
  const { ctx, cleanup } = mk()
  try {
    for (let i = 0; i < 5; i++) addEvent(ctx, 's1', { kind: 'note', text: `n${i}` })
    addEvent(ctx, 's2', { kind: 'note', text: 'other' })
    assert.deepEqual(events(ctx, 's1').map((e) => e.seq), [1, 2, 3, 4, 5])
    assert.deepEqual(events(ctx, 's1', 2, 2).map((e) => e.seq), [3, 4])
    assert.equal(events(ctx, 's2')[0]!.seq, 1)
  } finally { cleanup() }
})

test('addEvent keeps notes out of a pty terminal buffer', () => {
  const { ctx, cleanup } = mk()
  try {
    termSource(ctx, 'p', 'pty')
    addEvent(ctx, 'p', { kind: 'note', text: 'PTYNOTE' })
    addEvent(ctx, 'l', { kind: 'note', text: 'LOGNOTE' })
    assert.ok(!JSON.stringify(termRead(ctx, 'p', 0)).includes('PTYNOTE'))
    assert.ok(JSON.stringify(termRead(ctx, 'l', 0)).includes('LOGNOTE'))
  } finally { cleanup() }
})

test('memoryLevel is 0..100 and the seam can be replaced', () => {
  const n = memoryLevel()
  assert.ok(n >= 0 && n <= 100)
  const orig = mem.level
  mem.level = () => 7
  try { assert.equal(memoryLevel(), 7) } finally { mem.level = orig }
})

test('a stored event never carries a token shape', () => {
  const { ctx, cleanup } = mk()
  try {
    const gh = `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`, sk = `sk-ant-api03-${'x'.repeat(40)}`
    addEvent(ctx, 's1', { kind: 'tool_result', toolUseId: 'u', tail: `GITHUB=${gh}\nKEY=${sk}`, isError: false })
    const out = addEvent(ctx, 's1', { kind: 'text', text: `the key is ${sk}` })
    const stored = JSON.stringify(events(ctx, 's1'))
    assert.ok(!stored.includes(gh) && !stored.includes(sk))
    assert.ok(!JSON.stringify(out).includes(sk))
  } finally { cleanup() }
})

test('#12: thinking text is scrubbed like every other event, in the stored row and the one streamed', () => {
  const { ctx, cleanup } = mk()
  try {
    const sk = 'sk-ant-api03-' + 'a'.repeat(40)
    const out = addEvent(ctx, 's1', { kind: 'thinking', text: `I will use ${sk} to log in` })
    assert.ok(!JSON.stringify(out).includes(sk))
    assert.ok(!JSON.stringify(events(ctx, 's1')).includes(sk))
  } finally { cleanup() }
})

test('addEvent keeps the row valid JSON when text holds a citation-like or secret-like token', () => {
  const { ctx, cleanup } = mk()
  try {
    // redacting the serialized JSON let `entity:\S+` eat the closing quote and the rest of the object
    addEvent(ctx, 'j', { kind: 'note', text: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 see entity:foo' })
    const [e] = events(ctx, 'j')
    assert.equal(e!.kind, 'note')
    assert.ok(!(e as { text: string }).text.includes('abcdefghijklmnopqrstuvwxyz0123456789'))
  } finally { cleanup() }
})

test('events skips a corrupt stored row instead of failing the whole read (empty job view)', () => {
  const { ctx, cleanup } = mk()
  try {
    addEvent(ctx, 'k', { kind: 'note', text: 'one' })
    ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)').run('k', 2, '{"kind":"note","text":"cut')
    addEvent(ctx, 'k', { kind: 'note', text: 'three' })
    assert.deepEqual(events(ctx, 'k').map((e) => (e as { text: string }).text), ['one', 'three'])
  } finally { cleanup() }
})
