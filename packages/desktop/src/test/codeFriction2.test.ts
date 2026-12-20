import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import { codeCommands, resolveCommand } from '@boathouse/protocol'
import { codeError } from '../renderer/src/plugins/claude-code/errors'
import { stateLabel, stateOf } from '../renderer/src/plugins/claude-code/sessions/model'
import { statusOf } from '../renderer/src/plugins/claude-code/status'
import { buildRows, queueAfter } from '../renderer/src/plugins/claude-code/tab/model'

const s = (over: Partial<CodeSession> = {}): CodeSession => ({ id: 'x', agentId: 'a', repoId: 'r1', cwd: '/x', title: 't', prompt: '', source: 'user', state: 'idle', live: false, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, ...over })

test('the list and the header read one status: live idle is Idle, a failed turn is Failed, a limit wait is Waiting until', () => {
  const idle = s({ phase: 'running', live: true, state: 'idle' })
  assert.deepEqual([stateOf(idle), stateLabel(idle), statusOf(idle).label], ['idle', 'Idle', 'Idle'])
  const running = s({ phase: 'running', live: true, state: 'running', step: 'Running pnpm build' })
  assert.deepEqual([stateOf(running), stateLabel(running)], ['running', 'Running'])
  const failedTurn = s({ phase: 'running', live: true, state: 'idle', error: 'error_during_execution' })
  assert.deepEqual([stateOf(failedTurn), stateLabel(failedTurn), statusOf(failedTurn).tone], ['failed', 'Failed', 'bad'])
  const limit = s({ phase: 'needs_you', live: true, state: 'waiting', step: 'Resumes at 17:25' })
  assert.deepEqual([stateOf(limit), stateLabel(limit), statusOf(limit).until], ['waiting', 'Waiting until 17:25', '17:25'])
  const ask = s({ phase: 'needs_you', live: true, state: 'waiting', step: 'Resumes at 17:25', waiting: { kind: 'approval', title: 'Run it?', key: 'k' } as CodeSession['waiting'] })
  assert.equal(stateLabel(ask), 'Needs you') // a real ask wins over a stale step
  assert.equal(stateLabel(s({ phase: 'failed', state: 'failed' })), 'Failed')
  assert.equal(stateLabel(s({ phase: 'stopped', state: 'stopped' })), 'Done')
  assert.equal(stateLabel(s({ phase: 'done' })), 'Done')
})

test('failures read in plain words with a cause; Dev mode keeps the raw text', () => {
  const raw = 'Claude Code process exited with code 1\nError: ECONNREFUSED api.anthropic.com:443'
  assert.equal(codeError(raw, false), "Couldn't reach the Claude service (connection refused)")
  assert.equal(codeError(raw, true), raw)
  assert.equal(codeError('Error: ECONNREFUSED 127.0.0.1:5432 while running migrations', false), "Couldn't connect to 127.0.0.1:5432 (connection refused)")
  assert.equal(codeError('Claude Code process exited with code 137', false), 'Claude Code stopped unexpectedly (exit code 137)')
  assert.equal(codeError('error_during_execution', false), 'The turn failed partway through')
  assert.equal(codeError('Claude AI usage limit reached|1760000000', false), 'Claude usage limit reached')
  assert.equal(codeError('Budget of $5 reached', false), 'Budget of $5 reached')
  assert.equal(codeError('{"weird":true}\n at x (a.js:1:2)', false), 'Something went wrong.')
})

const ev = (seq: number, e: object): CodeEvent => ({ seq, at: seq, ...e }) as CodeEvent
const owner = (seq: number, text: string, queued = false, first = false) => ev(seq, { kind: 'note', from: 'owner', text: `Owner${queued ? ' (queued)' : ''}: ${text}`, ...(first ? { first: true } : {}) })
const result = (seq: number, o: object = {}) => ev(seq, { kind: 'result', costUsd: 0.31, turns: 1, durationMs: 1, subtype: 'success', ...o })
const status = (seq: number, state: string) => ev(seq, { kind: 'status', state })

test('a failed or stopped turn has a quiet note, a finished one has none', () => {
  const r = buildRows([result(1, { subtype: 'error_during_execution', failed: true }), owner(2, 'next'), result(3, { subtype: 'error_during_execution', stopped: true }), owner(4, 'again'), result(5)])
  const turns = r.filter((x) => x.kind === 'turn') // back-to-back results collapse into one row, so each is split by a message
  assert.deepEqual(turns.map((x) => x.kind === 'turn' && x.text), ['Failed', 'Stopped', ''])
  assert.deepEqual(turns.map((x) => x.kind === 'turn' && !!x.failed), [true, false, false])
})

test('the Queued caption clears when the server delivers the held messages (all of them go out as one), not at a turn end', () => {
  const sent = (seq: number, count: number) => ev(seq, { kind: 'queue', state: 'sent', count })
  const q = (events: CodeEvent[]) => buildRows(events).flatMap((x) => (x.kind === 'owner' ? [x.queued] : []))
  assert.deepEqual(q([status(1, 'running'), owner(2, 'first', true), owner(3, 'second', true), result(4), status(5, 'running')]), [true, true])
  assert.deepEqual(q([status(1, 'running'), owner(2, 'first', true), owner(3, 'second', true), result(4), status(5, 'running'), sent(6, 2)]), [false, false])
  assert.deepEqual(q([status(1, 'running'), owner(2, 'first', true), sent(3, 1), owner(4, 'second', true)]), [false, true])
})

test('a steer says it was a steer, and which running step it interrupted; a send to an idle session says nothing', () => {
  const rows = buildRows([
    owner(1, 'start', false, true), status(2, 'running'),
    ev(3, { kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm build' } }),
    owner(4, 'use yarn'),
    result(5), status(6, 'idle'), owner(7, 'and again'),
  ])
  const o = rows.flatMap((x) => (x.kind === 'owner' ? [x] : []))
  assert.deepEqual(o.map((x) => [!!x.steer, x.cut, x.waiting]), [[false, undefined, undefined], [true, undefined, true], [false, undefined, undefined]]) // the step was never aborted: the words wait for it, nothing is claimed as interrupted
})

test('/stop is the turn, /end is the session; the queue count survives a stopped turn only while the session lives', () => {
  const list = codeCommands('claude-code', 'session')
  assert.equal(resolveCommand('/stop', list)?.cmd.action, 'stop')
  assert.match(list.find((c) => c.name === 'stop')!.desc, /current turn/)
  assert.equal(resolveCommand('/end', list)?.cmd.action, 'end')
  assert.match(list.find((c) => c.name === 'end')!.desc, /session/)
  // the server hands queued messages on after an interrupt and says so with a `queue` event: the chip counts down by what it reports, not per ended turn
  assert.equal(queueAfter(2, [{ seq: 1, at: 1, kind: 'queue', state: 'sent', count: 2 }]), 0)
  assert.equal(queueAfter(2, [{ seq: 1, at: 1, kind: 'result', costUsd: 0, turns: 1, durationMs: 1, subtype: 'success' }]), 2)
})

test('a usage-limit wait that ends on another day carries the day', () => {
  const far = s({ phase: 'needs_you', live: true, state: 'waiting', step: 'Resumes at Sat Dec 20 17:25' })
  assert.deepEqual([statusOf(far).until, statusOf(far).label], ['Sat Dec 20 17:25', 'Waiting until Sat Dec 20 17:25'])
})
