import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { getDraft, resetDraftsCache, setDraft } from '../renderer/src/lib/composerDrafts'
import { sessionDraftKey } from '../renderer/src/plugins/claude-code/tab/draftKey'
import { friendlyModel, modelLabel, pendingSummary } from '../renderer/src/plugins/claude-code/tab/labels'
import { buildRows } from '../renderer/src/plugins/claude-code/tab/model'

const ev = (seq: number, e: object): CodeEvent => ({ seq, at: seq, ...e }) as CodeEvent
const result = (seq: number, o: object = {}) => ev(seq, { kind: 'result', costUsd: 0.31, turns: 1, durationMs: 1, subtype: 'success', ...o })
const texts = (es: CodeEvent[]) => buildRows(es).filter((r) => r.kind === 'turn').map((r) => r.kind === 'turn' && r.text)

test('a Stop that sends two results leaves one divider, and it says stopped', () => {
  assert.deepEqual(texts([result(1, { stopped: true }), result(2)]), ['Turn stopped · $0.31'])
  assert.deepEqual(texts([result(1), result(2, { stopped: true })]), ['Turn stopped · $0.31'])
  assert.deepEqual(texts([result(1), ev(2, { kind: 'note', from: 'owner', text: 'Owner: again' }), result(3)]), ['Turn finished · $0.31', 'Turn finished · $0.31'])
})

test('a coding session draft has its own key and survives a remount', () => {
  const store = new Map<string, string>()
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } })
  resetDraftsCache()
  setDraft(sessionDraftKey('s1'), 'half a thought')
  setDraft('bot-1', 'bot draft')
  resetDraftsCache() // the tab remounted (or the app reloaded)
  assert.equal(getDraft(sessionDraftKey('s1')), 'half a thought')
  assert.equal(getDraft(sessionDraftKey('s2')), '')
  assert.equal(getDraft('bot-1'), 'bot draft')
  setDraft(sessionDraftKey('s1'), '') // sent
  assert.equal(getDraft(sessionDraftKey('s1')), '')
})

test('the pending row is one short line, and the model chip reads one name for an alias and a full id', () => {
  assert.equal(pendingSummary('/a/b/greeting.ts\n+ export const hi = 1\n+ more'), '/a/b/greeting.ts')
  assert.ok(pendingSummary('/x/'.repeat(40)).length <= 64)
  assert.equal(friendlyModel('claude-sonnet-4-5'), 'Sonnet')
  assert.equal(modelLabel('sonnet', []), 'Sonnet')
  assert.equal(modelLabel('gpt-5', [{ id: 'gpt-5', label: 'GPT-5' }] as never), 'GPT-5')
})
