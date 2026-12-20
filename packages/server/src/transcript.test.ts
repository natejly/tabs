import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hub } from './events.js'
import { openDb } from './db.js'
import { Messages, Transcript } from './transcript.js'

test('seq is per-agent monotonic; updates bump updatedSeq but not seq', () => {
  const hub = new Hub()
  const seen: number[] = []
  hub.subscribe((ch, p) => ch === 'entry' && seen.push((p as { updatedSeq: number }).updatedSeq))
  const tx = new Transcript(openDb(':memory:'), hub)

  const a1 = tx.add('a', 's', { kind: 'notice', text: 'one' })
  const b1 = tx.add('b', 's', { kind: 'notice', text: 'b one' })
  const a2 = tx.add('a', 's', { kind: 'assistant_text', text: 'hel', streaming: true })
  assert.deepEqual([a1.seq, b1.seq, a2.seq], [1, 1, 2])
  assert.deepEqual([a1.updatedSeq, b1.updatedSeq, a2.updatedSeq], [1, 2, 3])

  const upd = tx.update(a2.entryId, { text: 'hello', streaming: false })!
  assert.equal(upd.seq, 2)
  assert.equal(upd.updatedSeq, 4)
  assert.deepEqual(upd.body, { kind: 'assistant_text', text: 'hello', streaming: false })
  assert.deepEqual(seen, [1, 2, 3, 4]) // every add/update is published

  // replay: only entries touched after `since`
  assert.deepEqual(tx.since(2, 'a').map((e) => e.entryId), [a2.entryId])
  assert.deepEqual(tx.since(0).map((e) => e.entryId), [a1.entryId, b1.entryId, a2.entryId])
  assert.equal(tx.replay(0).truncated, false)
  // paging: newest last, `before` is exclusive
  assert.deepEqual(tx.page('a').map((e) => e.seq), [1, 2])
  assert.deepEqual(tx.page('a', 2).map((e) => e.seq), [1])
  assert.equal(tx.update('missing', { text: 'x' } as never), undefined)
})

test('updatedSeq survives a restart (counter reloaded from the db)', () => {
  const db = openDb(':memory:')
  const t1 = new Transcript(db, new Hub())
  t1.add('a', 's', { kind: 'notice', text: 'x' })
  const t2 = new Transcript(db, new Hub())
  assert.ok(t2.add('a', 's', { kind: 'notice', text: 'y' }).updatedSeq > 1) // restarts skip ahead of the reserved mark, never back
})

test('messages.repair answers dangling tool_use blocks', () => {
  const m = new Messages(openDb(':memory:'))
  m.append('s', { role: 'user', content: 'hi' })
  m.append('s', { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }] })
  m.repair('s')
  const last = m.load('s').at(-1)!
  assert.equal(last.role, 'user')
  assert.deepEqual((last.content as { tool_use_id: string }[])[0].tool_use_id, 't1')
  m.repair('s') // idempotent
  assert.equal(m.load('s').length, 3)
})

test('page filters by sessionId', () => {
  const tx = new Transcript(openDb(':memory:'), new Hub())
  tx.add('a', 's1', { kind: 'notice', text: 'x' })
  tx.add('a', 's1', { kind: 'notice', text: 'y' })
  tx.add('a', 's2', { kind: 'notice', text: 'z' })
  assert.deepEqual(tx.page('a', undefined, 100, 's1').map((e) => e.seq), [1, 2])
  assert.deepEqual(tx.page('a', undefined, 100, 's2').map((e) => e.seq), [3])
  assert.deepEqual(tx.page('a', 3, 1).map((e) => e.sessionId), ['s1']) // the session before seq 3
})

test('lastTexts: newest owner/assistant text per agent, skipping tool noise, held and empty', () => {
  const tx = new Transcript(openDb(':memory:'), new Hub())
  tx.add('a', 's', { kind: 'user_message', text: 'hi', initiator: 'owner' } as never)
  tx.add('a', 's', { kind: 'assistant_text', text: 'hello **there**', streaming: false })
  tx.add('a', 's', { kind: 'assistant_text', text: 'secret', streaming: false, held: true })
  tx.add('a', 's', { kind: 'assistant_text', text: '', streaming: true })
  tx.add('a', 's', { kind: 'notice', text: 'noise' })
  tx.add('b', 's', { kind: 'notice', text: 'only noise' })
  assert.deepEqual(tx.lastTexts(), { a: 'hello **there**' })
})

test('lastFailed: an error is the outcome until a reply or owner message lands; noise is skipped; per agent', () => {
  const tx = new Transcript(openDb(':memory:'), new Hub())
  tx.add('a', 's1', { kind: 'user_message', text: 'hi', initiator: 'owner' } as never)
  const boom = tx.add('a', 's1', { kind: 'error', message: 'boom' })
  tx.add('a', 's1', { kind: 'notice', text: 'noise after' })
  tx.add('b', 's2', { kind: 'error', message: 'old' })
  tx.add('b', 's2', { kind: 'assistant_text', text: 'recovered', streaming: false })
  tx.add('c', 's3', { kind: 'error', message: 'old' })
  tx.add('c', 's3', { kind: 'user_message', text: 'again', initiator: 'owner' } as never)
  tx.add('d', 's4', { kind: 'notice', text: 'only noise' })
  assert.deepEqual(tx.lastFailed(), { a: { sessionId: 's1', seq: boom.seq } })
})

test('searchText: BM25 over entries_fts follows adds, text updates and deletes; stems, prefixes, skips streaming and NO_REPLY', () => {
  const tx = new Transcript(openDb(':memory:'), new Hub())
  const m = (text: string) => tx.add('a', 's', { kind: 'user_message', text, initiator: 'user' })
  const found = (q: string) => tx.searchText(q).map((e) => (e.body as { text: string }).text)
  const one = m('planning the berlin trip')
  m('berlin berlin berlin')
  m('unrelated chatter about lunch')
  tx.add('a', 's', { kind: 'assistant_text', text: 'berlin streaming draft', streaming: true })
  tx.add('a', 's', { kind: 'assistant_text', text: 'NO_REPLY', streaming: false })
  assert.deepEqual(found('berlin'), ['berlin berlin berlin', 'planning the berlin trip']) // higher term frequency ranks first
  assert.deepEqual(found('plan trips'), ['planning the berlin trip']) // porter stems both ways
  assert.deepEqual(found('lunc'), ['unrelated chatter about lunch']) // last word is a prefix
  tx.update(one.entryId, { text: 'paris weekend' })
  assert.deepEqual(found('berlin'), ['berlin berlin berlin'])
  assert.deepEqual(found('paris'), ['paris weekend'])
  const st = tx.add('a', 's', { kind: 'assistant_text', text: 'zanzibar finale', streaming: true })
  tx.update(st.entryId, { text: 'zanzibar finale partial' })
  assert.deepEqual(found('zanzibar'), [])
  tx.update(st.entryId, { text: 'zanzibar finale partial', streaming: false })
  assert.deepEqual(found('zanzibar'), ['zanzibar finale partial'])
  tx.removeAgent('a')
  assert.deepEqual(found('berlin'), [])
})

test('closeStreaming closes a reply left streaming by a crash: updatedSeq bumps and search finds the partial text', () => {
  const tx = new Transcript(openDb(':memory:'), new Hub())
  const e = tx.add('a', 's', { kind: 'assistant_text', text: 'partial zebra reply', streaming: true })
  assert.equal(tx.closeStreaming(), 1)
  const got = tx.get(e.entryId)!
  assert.ok(got.updatedSeq > e.updatedSeq)
  assert.equal((got.body as { streaming?: boolean }).streaming, false)
  assert.equal(tx.search('a', 'zebra', 0).length, 1)
  assert.equal(tx.closeStreaming(), 0)
})

test('messages.trim keeps the last N turns; 0 clears the session instead of throwing', () => {
  const msgs = new Messages(openDb(':memory:'))
  for (const t of ['a', 'b', 'c']) { msgs.append('s', { role: 'user', content: t }); msgs.append('s', { role: 'assistant', content: [{ type: 'text', text: `re ${t}` }] as never }) }
  msgs.trim('s', 2)
  assert.equal(msgs.load('s').length, 4)
  assert.doesNotThrow(() => msgs.trim('s', 0))
  assert.deepEqual(msgs.load('s'), [])
})

test('since: flags truncation once matches exceed the replay cap, and keeps the newest rows', () => {
  const tx = new Transcript(openDb(':memory:'), new Hub())
  for (let i = 0; i < 1000; i++) tx.add('a', 's', { kind: 'notice', text: String(i) })
  assert.equal(tx.replay(0, 'a').truncated, false) // exactly the cap: nothing lost
  tx.add('a', 's', { kind: 'notice', text: 'last' })
  const r = tx.replay(0, 'a')
  assert.equal(r.truncated, true)
  assert.equal(r.entries.length, 1000)
  assert.equal((r.entries.at(-1)!.body as { text: string }).text, 'last')
  assert.equal(tx.replay(1, 'a').truncated, false) // 1000 rows after seq 1 fit
  for (let i = 0; i < 201; i++) tx.add('b', 's', { kind: 'notice', text: 'x' })
  assert.equal(tx.replay(1000).truncated, true) // global replay cap is 200
})

test('find returns this session\'s matching owner and Bot messages, case-insensitive, oldest first', () => {
  const tx = new Transcript(openDb(':memory:'), new Hub())
  const a = tx.add('a', 's', { kind: 'user_message', text: 'Deploy the Thing' } as never)
  tx.add('a', 's', { kind: 'notice', text: 'thing' })
  tx.add('a', 'other', { kind: 'assistant_text', text: 'thing', streaming: false })
  const c = tx.add('a', 's', { kind: 'assistant_text', text: 'the THING is up', streaming: false })
  assert.deepEqual(tx.find('a', 's', 'thing').map((m) => m.entryId), [a.entryId, c.entryId])
  assert.deepEqual(tx.find('a', 's', '  '), [])
  const p = tx.add('a', 's', { kind: 'plan', todos: [{ content: 'Ship the THING', status: 'pending' }] } as never)
  assert.deepEqual(tx.find('a', 's', 'thing').map((m) => m.entryId), [a.entryId, c.entryId, p.entryId]) // plan steps are searched too
})
