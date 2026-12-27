import test from 'node:test'
import assert from 'node:assert/strict'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import { recent } from '../renderer/src/plugins/claude-code/sessions/model'
import { sessionPill } from '../renderer/src/plugins/claude-code/sessions/pills'
import { holdFiles, takeHeld } from '../renderer/src/plugins/claude-code/sessions/droppedFiles'
import { pasteThreadLink, threadLink } from '../renderer/src/plugins/claude-code/sessions/threadLink'
import { codeApi } from '../renderer/src/plugins/claude-code/api'
import { sideStart } from '../renderer/src/plugins/claude-code/tab/sideStart'

const rec = (id: string, over: Partial<CodeSession> = {}): CodeSession => ({ id, agentId: 'a', repoId: 'r1', title: id, state: 'idle', createdAt: 1, files: [], ...over }) as CodeSession

test('a watched pull request with running checks sorts with the working sessions and says Watching', () => {
  const held = rec('held', { endedAt: 1, linkedPrs: [{ url: 'u', watch: true, checks: 'pending', state: 'open' }] })
  assert.deepEqual(recent([rec('newer', { endedAt: 50 }), held], (x) => x).rows.map((s) => s.id), ['held', 'newer'])
  assert.equal(sessionPill(held)?.label, 'Watching')
  assert.equal(sessionPill(rec('done', { linkedPrs: [{ url: 'u', watch: true, checks: 'passed' }] })), undefined)
})

test('a side chat shows the owner question as theirs and folds the briefing', () => {
  const events: CodeEvent[] = [
    { seq: 1, at: 1, kind: 'note', from: 'system', first: true, text: 'Relay: Tabs side chat. <prior-transcript>' },
    { seq: 2, at: 1, kind: 'note', text: 'Side chat from "Alpha" (session a).' },
  ]
  const r = sideStart(events, { sideOf: { sessionId: 'a', title: 'Alpha', at: 1 }, prompt: 'Why?' })
  assert.deepEqual(r.events.map((e) => (e.kind === 'note' ? [e.from, e.text] : [])), [['owner', 'Owner: Why?']])
  assert.equal(r.brief?.title, 'Alpha')
  assert.match(r.brief!.text, /^Tabs side chat/)
  assert.equal(sideStart(events, { prompt: 'Why?' }).events, events, 'any other session is untouched')
})

test('files dropped on a row wait for that session only, once', () => {
  const files = [{ name: 'a.txt' } as File]
  holdFiles('s1', files)
  assert.deepEqual(takeHeld('s2'), [])
  assert.deepEqual(takeHeld('s1'), files)
  assert.deepEqual(takeHeld('s1'), [])
})

test('a pasted session link becomes a mention in the same repository and stays text elsewhere', async () => {
  const link = threadLink(rec('s2'))
  assert.equal(link, 'boathouse://thread/a/s2')
  const paste = (repoId: string): Promise<string> => new Promise((done) => {
    codeApi.session = async () => rec('s2', { repoId: 'r1', title: 'Two' }) as Awaited<ReturnType<typeof codeApi.session>>
    pasteThreadLink(rec('s1', { repoId }), 's2', link, (id, title) => done(`@${id} ${title}`), done)
  })
  assert.equal(await paste('r1'), '@s2 Two')
  assert.equal(await paste('other'), link)
})
