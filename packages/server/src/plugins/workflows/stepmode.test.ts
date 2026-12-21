import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { WorkflowRun } from '@boathouse/protocol'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { askCard, modeCard, modeGrants, resolveMode, setModeGrant, stepSkip } from './agent.js'
import { covers, insideWorkspace, waivesEdit } from './stepmode.js'

const tmp = (): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c9-mode-')))

test('Auto-accept edits stops at the workspace edge: ../, a sibling with the same prefix, a symlink out, a relative path and the folder itself are all outside', () => {
  const root = tmp()
  const ws = path.join(root, 'ws'), evil = path.join(root, 'ws-evil')
  fs.mkdirSync(ws); fs.mkdirSync(evil); fs.symlinkSync(evil, path.join(ws, 'link')); fs.symlinkSync(path.join(root, 'secret.txt'), path.join(ws, 'file-link'))
  try {
    assert.equal(insideWorkspace(path.join(ws, 'a.txt'), ws), true)
    assert.equal(insideWorkspace(path.join(ws, 'new', 'deep', 'a.txt'), ws), true) // a file about to be created
    assert.equal(insideWorkspace(path.join(ws, '..', 'ws-evil', 'a.txt'), ws), false)
    assert.equal(insideWorkspace(path.join(evil, 'a.txt'), ws), false) // shares the prefix, not the folder
    assert.equal(insideWorkspace(path.join(ws, 'link', 'a.txt'), ws), false) // a symlink that leads out
    assert.equal(insideWorkspace(path.join(ws, 'file-link'), ws), false) // a symlinked file whose target is outside
    assert.equal(insideWorkspace('a.txt', ws), false)
    assert.equal(insideWorkspace(ws, ws), false)
    assert.equal(insideWorkspace(path.join(ws, 'a\0.txt'), ws), false)
    assert.equal(insideWorkspace(path.join(ws, 'a.txt'), ''), false)
    assert.equal(insideWorkspace(path.join(ws, 'a.txt'), 'relative/ws'), false)
    assert.equal(insideWorkspace(undefined, ws), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('only the two Mac file-edit tools are waived, and only on this computer', () => {
  const root = tmp()
  try {
    const input = { path: path.join(root, 'a.txt') }
    assert.equal(waivesEdit('host_write_file', input, root, true), true)
    assert.equal(waivesEdit('host_edit_file', input, root, true), true)
    assert.equal(waivesEdit('host_shell', { ...input, command: 'rm -rf x' }, root, true), false)
    assert.equal(waivesEdit('file_edit', input, root, true), false)
    assert.equal(waivesEdit('host_write_file', input, root, false), false) // another computer
    assert.equal(waivesEdit('host_write_file', input, undefined, true), false) // no workspace
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a grant of Full access covers a request for Auto-accept edits; the other way round it does not', () => {
  assert.equal(covers('full_access', 'auto_accept_edits'), true)
  assert.equal(covers('auto_accept_edits', 'full_access'), false)
  assert.equal(covers(undefined, 'auto_accept_edits'), false)
})

const run = (workflow = 'wf'): WorkflowRun => ({ id: 'run-1234567', workflow, version: '1', status: 'running', tags: [], startedAt: 1, updatedAt: 1 })

test('a workflow file that asks for Full access gets an owner card first: no card answer, no elevation; Allow stores the grant; Deny runs it with normal approvals', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const ac = new AbortController()
    // a Bot (or anyone) writing `mode: 'full_access'` into a workflow file cannot set it: the step waits for the owner
    const waiting = resolveMode(ctx, run(), 'edit', { brief: 'b', mode: 'full_access' }, ac.signal)
    let settled = false
    void waiting.then(() => { settled = true })
    await waitFor(() => ctx.tx.page(ctx.agents.ensureMain().id).some((e) => e.body.kind === 'widget' && e.body.type === 'workflows.mode'))
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(settled, false)
    assert.deepEqual(modeGrants(ctx), {})
    const card = ctx.tx.page(ctx.agents.ensureMain().id).find((e) => e.body.kind === 'widget' && e.body.type === 'workflows.mode')!
    const w = { body: card.body, entryId: card.entryId } as never
    assert.equal((modeCard.actions.allow as { ownerOnly?: boolean }).ownerOnly, true)
    await modeCard.actions.allow!.run!(ctx, w, {}, async () => '')
    assert.equal(await waiting, 'full_access')
    assert.deepEqual(modeGrants(ctx), { wf: 'full_access' })
    // the grant now covers later steps of that workflow, with no second card
    assert.equal(await resolveMode(ctx, run(), 'again', { brief: 'b', mode: 'auto_accept_edits', workspace: '/tmp' }, ac.signal), 'auto_accept_edits')
    assert.equal(await resolveMode(ctx, run(), 'plain', { brief: 'b' }, ac.signal), 'full_access') // the workflow's own default
    assert.equal(await resolveMode(ctx, run(), 'ro', { brief: 'b', mode: 'read_only' }, ac.signal), 'read_only') // a step that says so keeps read-only
    assert.equal(await resolveMode(ctx, run(), 'ask', { brief: 'b', mode: 'ask' }, ac.signal), 'ask')
    // another workflow is not covered; the owner says no and the step runs with normal approvals
    const no = resolveMode(ctx, run('other'), 'edit', { brief: 'b', mode: 'full_access' }, ac.signal)
    await waitFor(() => ctx.tx.page(ctx.agents.ensureMain().id).filter((e) => e.body.kind === 'widget' && e.body.type === 'workflows.mode').length === 2)
    const second = ctx.tx.page(ctx.agents.ensureMain().id).filter((e) => e.body.kind === 'widget' && e.body.type === 'workflows.mode')[1]!
    await modeCard.actions.deny!.run!(ctx, { body: second.body, entryId: second.entryId } as never, {}, async () => '')
    assert.equal(await no, 'ask')
    assert.deepEqual(modeGrants(ctx), { wf: 'full_access' })
    setModeGrant(ctx, 'wf', 'ask')
    assert.deepEqual(modeGrants(ctx), {})
    assert.equal(stepSkip(ctx, 'no-such-thread'), false)
    assert.ok(askCard) // the question card is untouched
  } finally { cleanup() }
})

test('a step that is cancelled while it waits for the owner stops waiting', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const ac = new AbortController()
    const p = resolveMode(ctx, run('w2'), 'edit', { brief: 'b', mode: 'full_access' }, ac.signal)
    await new Promise((r) => setTimeout(r, 20))
    ac.abort()
    await assert.rejects(p, /cancelled/)
  } finally { cleanup() }
})
