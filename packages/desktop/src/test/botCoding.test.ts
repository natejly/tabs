import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CodeEvent, CodeSession } from '@grokbot/protocol'
import { tabsFor } from '../renderer/src/components/RightPane'
import { BotCoding } from '../renderer/src/components/code/BotCoding'
import { eventsToLines } from '../renderer/src/lib/code/terminal'

test('tabsFor: Coding only with sessions, Context only in Tweaker mode', () => {
  assert.ok(!tabsFor(false).includes('Coding'))
  assert.ok(!tabsFor(true).includes('Coding'))
  assert.ok(tabsFor(false, true).includes('Coding'))
  assert.ok(!tabsFor(false, true).includes('Context'))
  assert.ok(tabsFor(true, true).includes('Context') && tabsFor(true, true).includes('Coding'))
})

test('eventsToLines renders text, tool calls, results, notes and the finish line', () => {
  const b = { id: 's', at: 0 }
  const ev = [
    { ...b, seq: 1, kind: 'text', text: 'Hello' },
    { ...b, seq: 2, kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls   -la' } },
    { ...b, seq: 3, kind: 'tool_result', toolUseId: 't1', tail: 'a\nb\n', isError: false },
    { ...b, seq: 4, kind: 'tool_result', toolUseId: 't1', tail: 'boom', isError: true },
    { ...b, seq: 5, kind: 'tool_result', toolUseId: 't1', tail: '  ', isError: false },
    { ...b, seq: 6, kind: 'note', text: 'n' },
    { ...b, seq: 7, kind: 'status', state: 'idle' },
    { ...b, seq: 8, kind: 'result', costUsd: 0.5, turns: 1, durationMs: 1, subtype: 'success' },
  ] as unknown as CodeEvent[]
  assert.deepEqual(eventsToLines(ev), [
    { kind: 'text', text: 'Hello' },
    { kind: 'cmd', text: '$ Bash ls -la' },
    { kind: 'out', text: 'a\nb' },
    { kind: 'err', text: 'boom' },
    { kind: 'note', text: 'n' },
    { kind: 'note', text: '[idle]' },
    { kind: 'done', text: 'Finished · $0.50 · 1 turn' },
  ])
})

test('Coding body has session controls but no launch form', () => {
  const s = { id: '1', agentId: 'a', repoId: 'r', title: 'Fix it', state: 'running', live: true, costUsd: 1, turns: 1, createdAt: 1, branch: 'b' } as CodeSession
  const html = renderToStaticMarkup(createElement(BotCoding, { sessions: [s] }))
  assert.match(html, /Fix it/)
  assert.match(html, /Stop/)
  assert.match(html, /aria-label="Steer this session"/)
  assert.doesNotMatch(html, /New session|Start session|<form|<textarea/i)
})
