import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_PROMPT_CHARS, folderPathText, pasteBecomesFile, promptHistory, promptLengthError, recallStep, redirectsToComposer } from '../renderer/src/lib/composerPrefs'

test('a paste past the cap always attaches; a large one only when the switch is on', () => {
  assert.equal(pasteBecomesFile('x'.repeat(40_000), '', true), true)
  assert.equal(pasteBecomesFile('x'.repeat(40_000), '', false), false)
  assert.equal(pasteBecomesFile('x'.repeat(50), 'y'.repeat(MAX_PROMPT_CHARS), false), true)
  assert.equal(promptLengthError('ok'), null)
  assert.match(promptLengthError('x'.repeat(MAX_PROMPT_CHARS + 5))!, /5 too many/)
})

test('prompt recall walks older prompts and back to the draft', () => {
  const h = ['c', 'b', 'a']
  const s1 = recallStep(h, -1, 'up', 'draft')!
  assert.deepEqual(s1, { at: 0, text: 'c' })
  assert.deepEqual(recallStep(h, 2, 'up', 'd'), null)
  assert.deepEqual(recallStep(h, 0, 'down', 'draft'), { at: -1, text: 'draft' })
  assert.equal(recallStep(h, -1, 'down', 'd'), null)
  const e = (text: string, extra = {}) => ({ body: { kind: 'user_message', text, initiator: 'user', ...extra } })
  assert.deepEqual(promptHistory([e('a'), e('b'), e('b'), e('x', { from: {} }), { body: { kind: 'assistant_text', text: 'hi' } }, e('c')]), ['c', 'b', 'a'])
})

test('typing on the transcript goes to the composer, digits stay with a question', () => {
  const k = (key: string, o = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, ...o })
  assert.equal(redirectsToComposer(k('a'), false), true)
  assert.equal(redirectsToComposer(k('1'), true), false)
  assert.equal(redirectsToComposer(k('1'), false), true)
  assert.equal(redirectsToComposer(k('c', { metaKey: true }), false), false)
  assert.equal(redirectsToComposer(k('Enter'), false), false)
  assert.equal(folderPathText(['/a/b', '/c d']), '/a/b "/c d"')
})

test('zen keeps only the last reply of each turn', async () => {
  const { zenEntries } = await import('../renderer/src/lib/visibility')
  const u = (id: string) => ({ id, body: { kind: 'user_message', text: id, initiator: 'user' } })
  const a = (id: string) => ({ id, body: { kind: 'assistant_text', text: id } })
  const t = { id: 't', body: { kind: 'tool_call' } }
  const out = zenEntries([u('u1'), a('a1'), t, a('a2'), u('u2'), a('a3')] as never[]) as { id: string }[]
  assert.deepEqual(out.map((x) => x.id), ['u1', 't', 'a2', 'u2', 'a3'])
})

test('effort steps clamp at the ends', async () => {
  const { effortStepKey, stepLevel } = await import('../renderer/src/lib/composerMode')
  assert.equal(stepLevel(['low', 'medium', 'high'], 'high', 1), 'high')
  assert.equal(stepLevel(['low', 'medium', 'high'], 'medium', -1), 'low')
  assert.equal(effortStepKey({ code: 'Period', shiftKey: true, metaKey: false, ctrlKey: true, altKey: false }), 1)
  assert.equal(effortStepKey({ code: 'Period', shiftKey: true, metaKey: true, ctrlKey: true, altKey: false }), 0)
})

test('banner stack: most urgent first, dismissed stay closed', async () => {
  const { bannerView, dismissBanner } = await import('../renderer/src/lib/composerBanners')
  const b = (id: string, priority: number) => ({ id, kind: 'info' as const, priority, text: id })
  assert.deepEqual(bannerView('a', [b('x', 3), b('y', 1)], false).shown.map((i) => i.id), ['y'])
  assert.equal(bannerView('a', [b('x', 3), b('y', 1)], false).more, 1)
  dismissBanner('a', 'y')
  assert.deepEqual(bannerView('a', [b('x', 3), b('y', 1)], true).shown.map((i) => i.id), ['x'])
  assert.equal(bannerView('other', [b('y', 1)], false).shown.length, 1)
})

test('compact chip shows only for a long idle Claude session with a lapsed cache', async () => {
  const { compactChipShows, CACHE_IDLE_MS } = await import('../renderer/src/plugins/claude-code/tab/compactChip')
  const p = { claude: true, running: false, tokens: 50_000, idleMs: CACHE_IDLE_MS, sleeping: false }
  assert.equal(compactChipShows(p), true)
  assert.equal(compactChipShows({ ...p, idleMs: 1000 }), false)
  assert.equal(compactChipShows({ ...p, idleMs: 0, sleeping: true }), true)
  assert.equal(compactChipShows({ ...p, tokens: 100 }), false)
  assert.equal(compactChipShows({ ...p, running: true }), false)
  assert.equal(compactChipShows({ ...p, claude: false }), false)
})
