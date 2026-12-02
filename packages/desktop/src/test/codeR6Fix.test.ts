import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import type { StageItem } from '../renderer/src/lib/stage'
import { pickActive, rememberActive, resetBrowserTabs } from '../renderer/src/lib/browserTabs'
import { browserStatesNow, markDone, markFinished, resetBrowserStates } from '../renderer/src/lib/browserStates'
import { pageCardSlot } from '../renderer/src/lib/pageCard'
import { startEngineId } from '../renderer/src/lib/startEngine'
import { diffSummary } from '../renderer/src/plugins/claude-code/diffModel'
import { reviewable } from '../renderer/src/plugins/claude-code/status'
import { modelShown } from '../renderer/src/plugins/claude-code/tab/labels'
import { buildRows, queueAfter } from '../renderer/src/plugins/claude-code/tab/model'
import { buildTimeline } from '../renderer/src/plugins/claude-code/tab/timeline'

let seq = 0
const ev = (e: Record<string, unknown>): CodeEvent => ({ seq: ++seq, at: seq, ...e }) as CodeEvent
const result = (x: Record<string, unknown> = {}): CodeEvent => ev({ kind: 'result', costUsd: 0.1, turns: 1, durationMs: 1, subtype: 'success', ...x })

test('#3 a steer-cut result does not end the queue: the queued message stays Queued until the server says it went out', () => {
  const evs: CodeEvent[] = [
    ev({ kind: 'status', state: 'running' }),
    ev({ kind: 'note', text: 'Owner: slow', from: 'owner', first: true }),
    ev({ kind: 'note', text: 'Owner (queued): also add a README', from: 'owner' }),
    ev({ kind: 'note', text: 'Owner: use tabs', from: 'owner' }),
    result({ steered: true }),
  ]
  const rows = buildRows(evs, { engine: 'claude-code' })
  assert.equal(rows.find((r) => r.kind === 'owner' && r.text === 'also add a README' && r.kind === 'owner' && r.queued) !== undefined, true, 'still queued after the cut-short turn')
  assert.equal(rows.find((r) => r.kind === 'turn')?.text, '', 'no "Cut short" label')
  const turnEnd = buildRows([...evs, result()], { engine: 'claude-code' })
  assert.equal(turnEnd.find((r) => r.kind === 'owner' && r.text === 'also add a README' && r.queued) !== undefined, true, 'a turn end alone does not release it: the server says when it is delivered')
  const after = buildRows([...evs, result(), ev({ kind: 'queue', state: 'sent', count: 1 })], { engine: 'claude-code' })
  assert.equal(after.find((r) => r.kind === 'owner' && r.text === 'also add a README' && r.queued), undefined, 'the server delivered it')
  // the composer's count follows the same signal
  assert.equal(queueAfter(1, [result({ steered: true })]), 1)
  assert.equal(queueAfter(1, [ev({ kind: 'queue', state: 'sent', count: 1 })]), 0)
})

test('#3 the skipped note folds into the call as "Skipped: you steered"', () => {
  const evs: CodeEvent[] = [
    ev({ kind: 'status', state: 'running' }),
    ev({ kind: 'tool_use', toolUseId: 't1', name: 'Bash', input: { command: 'sleep 1' } }),
    ev({ kind: 'note', text: 'Waiting for approval: Bash' }),
    ev({ kind: 'note', text: 'Skipped: Bash (you steered)' }),
  ]
  const text = JSON.stringify(buildTimeline(evs, { engine: 'claude-code', live: true }))
  assert.match(text, /Skipped: you steered/)
  assert.doesNotMatch(text, /Skipped: Bash \(you steered\)/)
})

test('#8 the model chip names the model only when it differs from the engine', () => {
  assert.equal(modelShown('Codex', 'Codex'), '')
  assert.equal(modelShown('codex', 'Codex'), '')
  assert.equal(modelShown('GPT-5.1 Codex Max', 'Codex'), 'GPT-5.1 Codex Max')
  assert.equal(modelShown('Sonnet', 'Claude Code'), 'Sonnet')
})

test('#10 page cards go above the answer that closes a turn that did work', () => {
  const e = (kind: string) => ({ type: 'entry', entry: { body: { kind } } })
  const tools = { type: 'tools' }
  assert.equal(pageCardSlot([e('user_message'), e('approval'), e('assistant_text')]), 2)
  assert.equal(pageCardSlot([e('user_message'), tools, e('assistant_text'), e('assistant_text')]), 2)
  assert.equal(pageCardSlot([e('user_message'), e('assistant_text')]), -1, 'a plain reply keeps the cards at the foot')
  assert.equal(pageCardSlot([e('user_message'), e('approval')]), -1, 'a turn still working keeps them at the foot')
  assert.equal(pageCardSlot([]), -1)
})

test('#10 a run that ends marks every page of the Bot Done, not only the one it last acted on', () => {
  resetBrowserStates()
  markFinished('botweb:a', 'other')
  markDone('botweb:b')
  const s = browserStatesNow()
  assert.deepEqual(Object.keys(s.done).sort(), ['botweb:a', 'botweb:b'])
  assert.deepEqual(Object.keys(s.unread), ['botweb:a'], 'the other page is Done without an Unread mark')
})

test('#10 the Sessions start box opens on the Bot\'s own engine unless one was picked in its box', () => {
  const ready = ['claude-code', 'codex']
  assert.equal(startEngineId(ready, { id: 'b1', codingEngine: 'codex' }, { engine: 'claude-code' }), 'codex')
  assert.equal(startEngineId(ready, { id: 'b1', codingEngine: 'codex' }, { engine: 'claude-code', engineBot: 'b1' }), 'claude-code', 'a pick made in this Bot\'s box wins')
  assert.equal(startEngineId(ready, { id: 'b2', codingEngine: 'codex' }, { engine: 'claude-code', engineBot: 'b1' }), 'codex', 'a pick for another Bot does not carry over')
  assert.equal(startEngineId(ready, { id: 'b3' }, { engine: 'codex' }), 'codex', 'no configured engine: the last one used')
  assert.equal(startEngineId(['claude-code'], { id: 'b1', codingEngine: 'codex' }, {}), 'claude-code', 'an engine that is not ready falls back')
})

test('gap 3 Review shows for a finished or idle session that left changes, and the Diff header reads "N files · +A −D"', () => {
  assert.equal(reviewable('ready', 2), true)
  assert.equal(reviewable('idle', 1), true)
  assert.equal(reviewable('running', 3), false)
  assert.equal(reviewable('ready', 0), false)
  assert.equal(diffSummary(3, 10, 2), '3 files · +10 −2')
  assert.equal(diffSummary(1, 1, 0), '1 file · +1 −0')
})

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
test('gap 5 switching Bots and back puts the session tab you had in front back, not the Sessions page', () => {
  resetBrowserTabs()
  const it = (id: string, kind: string, botId: string): StageItem => ({ id, kind, botId, ref: id, title: id })
  const items = [it('pane:a:Sessions', 'pane', 'a'), it('code:s1', 'code', 'a'), it('codeview:diff:s1', 'codeview', 'a'), it('pane:b:Sessions', 'pane', 'b')]
  rememberActive('a', 'code:s1')
  rememberActive('b', 'pane:b:Sessions')
  assert.equal(pickActive(items, new Set(['a']), 'pane:b:Sessions', 'a'), 'code:s1', 'Bot b was in front: a gets its session back')
  assert.equal(pickActive(items, new Set(['b']), 'code:s1', 'b'), 'pane:b:Sessions')
  assert.equal(pickActive(items, new Set(['a']), null, 'a'), 'code:s1')
})

test('task notes: one live line that updates in place; a finished task leaves no row; a failure keeps one line', () => {
  const long = 'cd packages/server && sed -i s/a/b/ ' + 'x'.repeat(300)
  const started = [ev({ kind: 'status', state: 'running' }), ev({ kind: 'note', text: `Task started: ${long}` })]
  const run = buildRows(started, { engine: 'claude-code' }).filter((r) => r.kind === 'task')
  assert.equal(run.length, 1)
  assert.ok(run[0]!.text.startsWith('Running: ') && run[0]!.text.length < 100)
  const done = buildRows([...started, ev({ kind: 'note', text: `Task completed: ${long} (The server now reads PATH)` })], { engine: 'claude-code' })
  assert.equal(done.some((r) => r.kind === 'task' || r.kind === 'note'), false, 'finished: no separate row')
  const two = buildRows([...started, ev({ kind: 'note', text: 'Task started: second' })], { engine: 'claude-code' }).filter((r) => r.kind === 'task')
  assert.equal(two.length, 1, 'several running tasks share one line')
  assert.match(two[0]!.text, /Running: second \(\+1 more tasks running\)/)
  const failed = buildRows([...started, ev({ kind: 'note', text: `Task failed: ${long} (exit 1)` })], { engine: 'claude-code' }).filter((r) => r.kind === 'task')
  assert.equal(failed.length, 1)
  assert.ok(failed[0]!.text.startsWith('Failed: '))
  assert.equal(buildRows([...started, ev({ kind: 'status', state: 'idle' })], { engine: 'claude-code' }).some((r) => r.kind === 'task'), false, 'a stopped session has no running task')
})

test('steers: one bubble per message; "interrupted" only when the step really ended in an abort', () => {
  const base = [ev({ kind: 'status', state: 'running' }), ev({ kind: 'note', text: 'Owner: go', from: 'owner', first: true }), ev({ kind: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'cd /x && sleep 5' } })]
  const queued = ev({ kind: 'note', text: 'Owner (queued): fix all unresolved', from: 'owner' })
  const again = ev({ kind: 'note', text: 'Owner: fix all unresolved', from: 'owner' })
  const rows = buildRows([...base, queued, again], { engine: 'claude-code' }).filter((r) => r.kind === 'owner' && r.text === 'fix all unresolved')
  assert.equal(rows.length, 1, 'the delivered copy updates the queued bubble')
  assert.equal((rows[0] as { queued: boolean }).queued, false)
  const waiting = buildRows([...base, ev({ kind: 'note', text: 'Owner: whats going on?', from: 'owner' })], { engine: 'claude-code' }).find((r) => r.kind === 'owner' && r.text === 'whats going on?') as { cut?: string; waiting?: true }
  assert.equal(waiting.cut, undefined)
  assert.equal(waiting.waiting, true)
  const ranOn = buildRows([...base, ev({ kind: 'note', text: 'Owner: whats going on?', from: 'owner' }), ev({ kind: 'tool_result', toolUseId: 'b1', tail: 'done', isError: false })], { engine: 'claude-code' }).find((r) => r.kind === 'owner' && r.text === 'whats going on?') as { cut?: string; after?: string }
  assert.equal(ranOn.cut, undefined)
  assert.match(ranOn.after ?? '', /sleep 5/)
  const aborted = buildRows([...base, ev({ kind: 'note', text: 'Owner: stop it', from: 'owner' }), ev({ kind: 'tool_result', toolUseId: 'b1', tail: 'Command was aborted before completion', isError: true })], { engine: 'claude-code' }).find((r) => r.kind === 'owner' && r.text === 'stop it') as { cut?: string }
  assert.match(aborted.cut ?? '', /sleep 5/)
})
