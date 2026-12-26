import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { canMergeBack, FOLDER_GONE, type CodeEvent } from '@boathouse/protocol'
import '../../testutil.js' // loads the plugin in its usual order (its modules import each other)
import type { Ctx } from '../../ctx.js'
import { carryTranscript, folderProblem, lastReply, sideSeed } from './sidechat.js'

const ev = (seq: number, e: object): CodeEvent => ({ seq, at: seq, ...e }) as CodeEvent

test('lastReply joins the text of the last turn only and skips subagent text', () => {
  const evs = [ev(1, { kind: 'text', text: 'old' }), ev(2, { kind: 'result' }), ev(3, { kind: 'text', text: 'first' }), ev(4, { kind: 'text', text: 'hidden', agent: 'x' }), ev(5, { kind: 'text', text: 'second' }), ev(6, { kind: 'result' })]
  assert.equal(lastReply(evs), 'first\n\nsecond')
  assert.equal(lastReply([]), '')
})

test('merge back needs a fork or side chat with a finished turn', () => {
  assert.equal(canMergeBack({ turns: 1, state: 'idle' }), false)
  assert.equal(canMergeBack({ sideOf: { sessionId: 'a', at: 1 }, turns: 0, state: 'idle' }), false)
  assert.equal(canMergeBack({ sideOf: { sessionId: 'a', at: 1 }, turns: 1, state: 'running' }), false)
  assert.equal(canMergeBack({ forkedFrom: { sessionId: 'a', at: 1 }, turns: 2, state: 'idle' }), true)
})

test('the side chat brief keeps the owner question last and says read-only', () => {
  const s = sideSeed('<record>', 'why?')
  assert.ok(s.includes('read-only') && s.endsWith("Question (the owner's own words): why?"))
})

test('a missing local folder pauses sending; a present one does not', () => {
  const ctx = { bridge: { isHome: () => false } } as unknown as Ctx
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'side-'))
  assert.equal(folderProblem(ctx, { cwd: dir }), undefined)
  assert.equal(folderProblem(ctx, { cwd: path.join(dir, 'gone') }), FOLDER_GONE)
  assert.equal(folderProblem(ctx, { cwd: path.join(dir, 'gone'), remote: true, machineId: 'm' }), undefined)
})

test('carryTranscript copies the transcript into the new folder\'s project dir', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'side-home-'))
  const id = '11111111-2222-3333-4444-555555555555'
  const old = path.join(home, '.claude', 'projects', '-old-folder')
  fs.mkdirSync(path.join(old, id), { recursive: true })
  fs.writeFileSync(path.join(old, `${id}.jsonl`), '{}\n')
  fs.writeFileSync(path.join(old, id, 'x.txt'), 'x')
  const prev = process.env.CLAUDE_CONFIG_DIR
  delete process.env.CLAUDE_CONFIG_DIR
  try {
    assert.equal(carryTranscript({} as Ctx, { sdkSessionId: id }, '/new/folder', home), true)
    assert.ok(fs.existsSync(path.join(home, '.claude', 'projects', '-new-folder', `${id}.jsonl`)))
    assert.ok(fs.existsSync(path.join(home, '.claude', 'projects', '-new-folder', id, 'x.txt')))
    assert.equal(carryTranscript({} as Ctx, { sdkSessionId: '99999999-2222-3333-4444-555555555555' }, '/other', home), false)
    assert.equal(carryTranscript({} as Ctx, { sdkSessionId: '../etc' }, '/other', home), false)
  } finally { if (prev !== undefined) process.env.CLAUDE_CONFIG_DIR = prev }
})

// ---- with a repo, the fake agent and the real runner ----
import { execFileSync } from 'node:child_process'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, init, installFake, say } from './fakesdk.js'
import { mem } from './memory.js'
import { create, stop } from './runner.js'
import { DEFAULT_CONFIG, events, saveConfig, sessions, type Rec } from './store.js'
import { mergeBack, moveToProject, sideChat } from './sidechat.js'

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })

test('side chat shares the folder, stays out of the list, shows in the lineage; move to project carries the conversation', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const mk = (name: string) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `side-${name}-`))); git(d, 'init', '-q', '-b', 'main'); git(d, 'commit', '-q', '--allow-empty', '-m', 'init'); return d }
  const a = mk('a'), b = mk('b')
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'ra', label: 'A', path: a, base: 'main' }, { id: 'rb', label: 'B', path: b, base: 'main' }] })
  const fake = installFake([[init(), say('main answer'), { wait: new Gate().promise }], [init(), say('side answer'), { wait: new Gate().promise }], [init(), say('after move'), { wait: new Gate().promise }]])
  const orig = mem.level; mem.level = () => 50
  const app = createApp(ctx, 'tok')
  const http = (p: string, method = 'GET', body?: unknown) => app.request(`/api/claude-code${p}`, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  try {
    const s = await create(ctx, { agentId: ctx.agents.ensureMain().id, source: 'user', repoId: 'ra', prompt: 'work', title: 'Main', worktree: 'none', origin: 'user' }) as Rec
    await waitFor(() => events(ctx, s.id).some((e) => e.kind === 'text'))
    const side = await sideChat(ctx, s.id, 'why is the sky blue?')
    assert.equal(side.cwd, s.cwd); assert.equal(side.sideOf?.sessionId, s.id); assert.equal(side.madeWt, undefined); assert.deepEqual(side.bots, [])
    await waitFor(() => events(ctx, side.id).some((e) => e.kind === 'text'))
    const list = (await (await http('/sessions')).json()) as { id: string }[]
    assert.ok(list.some((x) => x.id === s.id) && !list.some((x) => x.id === side.id), 'hidden from the list')
    assert.ok(((await (await http('/sessions?side=1')).json()) as { id: string }[]).some((x) => x.id === side.id))
    const lin = (await (await http(`/sessions/${s.id}/lineage`)).json()) as { items: { id: string; relation: string }[] }
    assert.ok(lin.items.some((i) => i.id === side.id && i.relation === 'Side chat'))
    assert.equal((await http(`/sessions/${s.id}/merge-back`, 'POST')).status, 409, 'a plain session does not merge back')
    await assert.rejects(sideChat(ctx, side.id, 'again'), /no side chats of its own/)
    // move: refused while it runs, then fine once stopped
    await assert.rejects(moveToProject(ctx, s.id, { repoId: 'rb' }), /idle/)
    await stop(ctx, s.id); await stop(ctx, side.id)
    // archiving the parent takes its side chat along, and bringing it back returns both
    assert.equal((await http(`/sessions/${s.id}/archive`, 'POST', { on: true })).status, 200)
    assert.ok(sessions(ctx).get(side.id)?.archivedAt)
    assert.equal((await http(`/sessions/${s.id}/archive`, 'POST', { on: false })).status, 200)
    assert.equal(sessions(ctx).get(side.id)?.archivedAt, undefined)
    sessions(ctx).put({ ...sessions(ctx).get(side.id)!, turns: 1, state: 'idle', live: false })
    const mb = await mergeBack(ctx, side.id)
    assert.equal(mb.into, s.id)
    await waitFor(() => events(ctx, s.id).some((e) => e.kind === 'note' && /From the side chat "Side: why is the sky blue\?"/.test(e.text)))
    assert.ok(sessions(ctx).get(side.id)?.mergedBackAt)
    await stop(ctx, s.id)
    const moved = await moveToProject(ctx, s.id, { repoId: 'rb' })
    assert.equal(moved.cwd, b); assert.equal(moved.repoId, 'rb'); assert.equal(sessions(ctx).get(s.id)?.cwd, b)
    assert.ok(events(ctx, s.id).some((e) => e.kind === 'note' && /Moved to B/.test(e.text)))
    await assert.rejects(moveToProject(ctx, s.id, { repoId: 'rb' }), /already in/)
    fs.rmSync(b, { recursive: true, force: true })
    assert.equal(((await (await http(`/sessions/${s.id}/folder`)).json()) as { gone: boolean }).gone, true)
    assert.equal((await http(`/sessions/${s.id}/send`, 'POST', { text: 'hi' })).status, 409, 'sending pauses while the folder is gone')
    // deleting a session deletes the side chats asked from it where it still is
    sessions(ctx).put({ ...sessions(ctx).get(side.id)!, cwd: sessions(ctx).get(s.id)!.cwd })
    assert.equal((await http(`/sessions/${s.id}`, 'DELETE')).status, 200)
    assert.equal(sessions(ctx).get(side.id), undefined)
  } finally {
    for (const x of sessions(ctx).list()) await stop(ctx, x.id).catch(() => {})
    fake.restore(); mem.level = orig; cleanup(); fs.rmSync(a, { recursive: true, force: true })
  }
})
