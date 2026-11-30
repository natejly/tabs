import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { judge, transcriptTail, type Sig } from './watch.js'

const lim = { idleMs: 5 * 60_000, capMs: 120 * 60_000 }
const NOW = 10_000_000
const sig = (o: Partial<Sig> = {}): Sig => ({ state: 'running', asking: false, turnAt: NOW - 60_000, activeAt: NOW - 60_000, ...o })
const kind = (o: Partial<Sig>, now = NOW) => judge(sig(o), now, lim).kind

test('done: transcript end_turn or agents done/stopped, once quiet', () => {
  assert.deepEqual(judge(sig({ transcript: { at: NOW - 60_000, endTurn: true, text: 'ok' } }), NOW, lim), { kind: 'done', text: 'ok' })
  assert.equal(kind({ agent: 'done' }), 'done')
  assert.equal(kind({ agent: 'stopped' }), 'done')
})

test('not done while a tool is in flight or recently active', () => {
  assert.equal(kind({ agent: 'done', toolSince: NOW - 40_000 }), 'running')
  assert.equal(kind({ agent: 'done', activeAt: NOW - 5_000 }), 'running')
  assert.equal(kind({ transcript: { at: NOW - 5_000, endTurn: true } }), 'running')
  assert.equal(kind({ transcript: { at: NOW - 60_000, endTurn: false }, agent: 'working' }), 'running')
})

test('waiting: agents blocked with an unfinished turn', () => {
  assert.equal(kind({ agent: 'blocked' }), 'waiting')
  assert.equal(kind({ agent: 'blocked', transcript: { at: NOW - 60_000, endTurn: false } }), 'waiting')
})

test('blocked after a finished turn is done once quiet, never waiting', () => {
  assert.equal(kind({ agent: 'blocked', transcript: { at: NOW - 60_000, endTurn: true } }), 'done')
  assert.equal(kind({ agent: 'blocked', transcript: { at: NOW - 5_000, endTurn: true } }), 'running')
})

test('owner-held sessions are exempt from idle and cap, idle sessions are ignored', () => {
  const old = { turnAt: 0, activeAt: 0 }
  assert.equal(kind({ ...old, asking: true }), 'running')
  assert.equal(kind({ ...old, state: 'waiting', agent: 'blocked' }), 'running')
  assert.equal(kind({ ...old, asking: true, agent: 'blocked' }), 'running')
  assert.equal(kind({ ...old, state: 'idle' }), 'running')
})

test('silence past stallMin stalls; a tool in flight does not, the cap still fails', () => {
  assert.deepEqual(judge(sig({ activeAt: NOW - 6 * 60_000 }), NOW, lim), { kind: 'stalled', reason: 'No activity for 5 min' })
  assert.equal(kind({ activeAt: NOW - 6 * 60_000, transcript: { at: NOW - 60_000, endTurn: false } }), 'running') // transcript growth counts
  assert.equal(kind({ activeAt: NOW - 30 * 60_000, toolSince: NOW - 30 * 60_000 }), 'running')
  assert.deepEqual(judge(sig({ turnAt: NOW - 121 * 60_000, toolSince: 1 }), NOW, lim), { kind: 'failed', reason: 'Hit the 120 min turn cap' })
  assert.deepEqual(judge(sig({ turnAt: NOW - 31 * 60_000, toolSince: 1 }), NOW, { ...lim, capMs: 30 * 60_000 }), { kind: 'failed', reason: 'Hit the 30 min turn cap' })
})

test('no turn cap when unset: a long turn keeps running, silence still stalls', () => {
  const open = { idleMs: lim.idleMs }
  assert.deepEqual(judge(sig({ turnAt: NOW - 24 * 60 * 60_000, activeAt: NOW - 60_000, toolSince: 1 }), NOW, open), { kind: 'running' })
  assert.deepEqual(judge(sig({ turnAt: NOW - 24 * 60 * 60_000, activeAt: NOW - 60_000 }), NOW, open), { kind: 'running' })
  assert.deepEqual(judge(sig({ turnAt: NOW - 24 * 60 * 60_000, activeAt: NOW - 6 * 60_000 }), NOW, open), { kind: 'stalled', reason: 'No activity for 5 min' })
})

test('transcriptTail reads the last turn entry from any project folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-tail-'))
  const old = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = dir
  try {
    fs.mkdirSync(path.join(dir, 'projects', '-x'), { recursive: true })
    const f = path.join(dir, 'projects', '-x', 'sess1.jsonl')
    const line = (o: unknown) => `${JSON.stringify(o)}\n`
    fs.writeFileSync(f, line({ type: 'user', message: { content: 'hi' } }) + 'x'.repeat(70_000) + '\n' + line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'All ' }, { type: 'tool_use' }, { type: 'text', text: 'done' }] } }) + line({ type: 'summary' }) + '{bad')
    const t = transcriptTail('sess1')!
    assert.deepEqual([t.endTurn, t.text], [true, 'All done'])
    assert.equal(t.at, fs.statSync(f).mtimeMs)
    fs.appendFileSync(f, '\n' + line({ type: 'user', message: { content: 'more' } }))
    assert.equal(transcriptTail('sess1')!.endTurn, false)
    assert.equal(transcriptTail('nope'), undefined)
  } finally { old === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = old); fs.rmSync(dir, { recursive: true, force: true }) }
})
