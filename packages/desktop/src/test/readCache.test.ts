import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeSession } from '@boathouse/protocol'
import { forgetSession, sessionReads, tabSessionCache, viewSessionCache } from '../renderer/src/plugins/claude-code/tab/readCache'
import { forgetKept, keepEvents, keepScroll, keptEvents, keptScroll } from '../renderer/src/plugins/claude-code/tab/viewKeep'

const rec = (id: string) => ({ id }) as CodeSession
const ev = (n: number) => Array.from({ length: n }, (_, i) => ({ seq: i + 1, at: 0, kind: 'text' as const, text: '' }))

test('a view reads the record the session tab has, until it has its own; a deleted session leaves nothing', () => {
  tabSessionCache.set('s1', rec('s1'))
  assert.equal(viewSessionCache.get('s1')?.id, 's1')
  const own = { ...rec('s1'), title: 'own' }
  viewSessionCache.set('s1', own)
  assert.equal(viewSessionCache.get('s1'), own)
  const other = sessionReads<number>()
  other.set('s1:x', 1); other.set('s10', 2)
  forgetSession('s1')
  assert.equal(viewSessionCache.get('s1'), undefined)
  assert.equal(tabSessionCache.get('s1'), undefined)
  assert.equal(other.get('s1:x'), undefined)
  assert.equal(other.get('s10'), 2, 'another session whose id starts the same stays')
})

test('kept transcripts are bounded by sessions and by events, keeping the one just left', () => {
  for (let i = 0; i < 14; i++) keepEvents(`n${i}`, ev(1), 1)
  assert.equal(keptEvents('n1'), undefined)
  assert.ok(keptEvents('n2'))
  keepEvents('big', ev(40_000), 40_000)
  assert.equal(keptEvents('n13'), undefined)
  assert.equal(keptEvents('big')?.after, 40_000)
  keepScroll('big', 10, false)
  forgetKept('big')
  assert.equal(keptEvents('big'), undefined)
  assert.equal(keptScroll('big'), undefined)
})
