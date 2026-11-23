import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody } from '@boathouse/protocol'
import { codeToastParts } from '../renderer/src/lib/toastText'
import { visibleEntry } from '../renderer/src/lib/visibility'
import { final } from '../renderer/src/plugins/claude-code/tab/CommitSheet'

const entry = (body: unknown): Entry => ({ seq: 1, updatedSeq: 1, entryId: 'e1', agentId: 'a', sessionId: 's', body: body as EntryBody, createdAt: 1 })
const approval = (status: string, open?: { label: string; kind: string; ref: string }) =>
  entry({ kind: 'approval', approvalId: 'a', toolUseId: 't', surface: 'host_shell', title: 'Claude Code: Write', summary: 'Write', detail: '', status, ...(open ? { open } : {}) })
const code = { label: 'Open session', kind: 'code', ref: 's1' }

test('a coding session settled approval is not a chat line; pending, denied and other approvals stay; Dev mode shows all', () => {
  assert.equal(visibleEntry(approval('approved', code), false), false)
  assert.equal(visibleEntry(approval('auto_approved', code), false), false)
  assert.equal(visibleEntry(approval('approved', code), true), true)
  assert.equal(visibleEntry(approval('pending', code), false), true)
  assert.equal(visibleEntry(approval('denied', code), false), true)
  assert.equal(visibleEntry(approval('approved'), false), true)
})

test('a session note splits into a head and the title, so the toast button sits with its text', () => {
  assert.deepEqual(codeToastParts('Finished: Unicode SCEN:uni'), { title: 'Finished: Unicode SCEN:uni', description: 'Unicode SCEN:uni' })
  assert.deepEqual(codeToastParts('Failed: Try: the thing'), { title: 'Failed: Try: the thing', description: 'Try: the thing' })
  const long = codeToastParts('Failed: Migrations SCEN:crash4 and a very long session title')
  assert.ok(long.title.length <= 40 && long.title.startsWith('Failed: Migrations') && long.title.endsWith('…'))
  assert.equal(long.description, 'Migrations SCEN:crash4 and a very long session title')
  assert.deepEqual(codeToastParts('Needs you'), { title: 'Needs you' })
})

test('commit sheet: before the commit, "nothing to push yet" is not a final no; a missing remote is', () => {
  assert.equal(final('Nothing to push: no commits on this branch yet.'), undefined)
  assert.equal(final('Commit and push first.'), undefined)
  assert.equal(final('Push the branch first.'), undefined)
  assert.equal(final('There is no origin remote.'), 'There is no origin remote.')
  assert.equal(final(undefined), undefined)
})
