import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelLabel, prettyModel } from '../renderer/src/plugins/claude-code/tab/labels'
import { parseLog, pickTerminal, peekShell, takeShell, wantShell } from '../renderer/src/plugins/claude-code/tab/sessionLog'
import { activeSessions, type SessionRow } from '../renderer/src/lib/codingSessions'
import { buildRows, commandScore, type OCommand, type Source } from '../renderer/src/lib/omnibox'

test('a Codex model reads in words, not the raw lowercase id', () => {
  assert.equal(modelLabel('codex', []), 'Codex')
  assert.equal(prettyModel('gpt-5.1-codex-max'), 'GPT-5.1 Codex Max')
  assert.equal(modelLabel('sonnet', []), 'Sonnet')
  assert.equal(modelLabel('gpt-5', [{ id: 'gpt-5', label: 'GPT-5 (listed)' }] as never), 'GPT-5 (listed)')
})

test('terminal tab choice: the run just started wins, the session is the fallback', () => {
  assert.equal(pickTerminal('session', ['a', 'b'], 'b', 'session'), 'b')
  assert.equal(pickTerminal('session', ['a'], 'zzz', 'session'), 'session') // asked for one that is not listed yet
  assert.equal(pickTerminal('session', ['a'], undefined, 'a'), 'a') // the shown one stays
  assert.equal(pickTerminal('session', ['a'], undefined, 'gone'), 'session') // the shown one closed
  wantShell('s1', 'sh9')
  assert.equal(peekShell('s1'), 'sh9')
  takeShell('s1')
  assert.equal(peekShell('s1'), undefined)
})

test('the event log keeps dim text and drops other escapes', () => {
  const segs = parseLog('\x1b[2mBash\x1b[0m echo hi\r\nok\x1b[31m!')
  assert.deepEqual(segs.map((s) => [s.t, s.dim]), [['Bash', true], [' echo hi\nok', false], ['!', false]])
})

test('Details counts every engine\'s live sessions, not idle or ended ones', () => {
  const row = (state: string, live = true, kind: 'code' | 'terminal' = 'code'): SessionRow => ({ id: state, kind, title: state, live, state, files: 0, at: 1 })
  assert.deepEqual(activeSessions([row('running'), row('waiting'), row('idle'), row('stopped', false), row('running', true, 'terminal')]).map((r) => r.id), ['running', 'waiting'])
})

const cmd = (label: string, extra: Partial<OCommand> = {}): OCommand => ({ id: label, label, run: 'x', ...extra })
test('"> dev" no longer matches letters scattered across a label', () => {
  assert.equal(commandScore('dev', cmd('Hands-free voice')), 0)
  assert.ok(commandScore('dev', cmd('Open preview…', { keywords: 'localhost server dev site' })) > 0)
  assert.ok(commandScore('dev', cmd('Dev mode')) > 0)
})

test('the empty box offers recent coding sessions', () => {
  const src: Source = { bots: [], threads: [], items: [], now: 1, recent: [{ kind: 'task', id: 't1', title: 'Codex alpha', detail: 'Coding session · finished · Bot 02' }] }
  const rows = buildRows('', src)
  assert.ok(rows.some((r) => r.k === 'hit' && r.h.title === 'Codex alpha'))
})
