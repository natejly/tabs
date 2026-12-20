import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { effectiveWorkspace, isPlainFolder, PLAIN_NOTE, workspacesFor, type RequestFrame, type ResponseFrame } from '@boathouse/protocol'
import type { RemoteSpawnOpts } from '../../bridge-spawn.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { measuredLine, plainFacts } from './facts.js'
import { done, init, installFake, say, setup } from './fakesdk.js'
import { env as gitEnv } from './git.js'
import { mem } from './memory.js'
import { addRepo, redetect, resolveBotRepo, vcsOf } from './repos.js'
import { NO_CHECKPOINTS, canCheckpoint } from './checkpoint.js'
import { remote } from './remotespawn.js'
import { create, measure, noticeText, settled, stop } from './runner.js'
import { CAP, diffSnaps, parseRemote, remoteCmd, snapLocal } from './snapshot.js'
import { config, sessions, type Rec } from './store.js'

const tmp = (): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'plain-')))
const put = (d: string, f: string, body = 'x'): void => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), body) }
const caps = { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } as const
const MAC_DIR = '/Users/nate/Documents/notes'

test('snapshot diff counts added, changed and deleted files and ignores dependency folders', async () => {
  const d = tmp()
  try {
    put(d, 'a.txt', '1'); put(d, 'b.txt', '22'); put(d, 'c.txt', '333'); put(d, 'node_modules/x/i.js'); put(d, '.venv/lib/y.py'); put(d, '.git/HEAD')
    const before = await snapLocal(d)
    assert.deepEqual([...before.files.keys()].sort(), ['a.txt', 'b.txt', 'c.txt'])
    put(d, 'b.txt', 'changed!'); fs.rmSync(path.join(d, 'c.txt')); put(d, 'sub/new.txt'); put(d, 'node_modules/x/j.js')
    const r = diffSnaps(before, await snapLocal(d))
    assert.deepEqual([r.added, r.changed, r.deleted, r.capped], [['sub/new.txt'], ['b.txt'], ['c.txt'], false])
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})

test('snapshot listing is capped and says so', async () => {
  const d = tmp()
  try {
    for (let i = 0; i < 12; i++) put(d, `f${i}.txt`)
    const s = await snapLocal(d, 5)
    assert.deepEqual([s.files.size, s.capped], [5, true])
    assert.equal(CAP, 20_000)
    assert.equal(parseRemote(Array.from({ length: 8 }, (_, i) => `1 1 ./f${i}`).join('\n'), 5).capped, true)
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})

test('the remote listing command runs on this platform with plain sh and matches the local walk', async () => {
  const d = tmp()
  try {
    put(d, 'a b.txt', 'hello'); put(d, 'src/z.ts', 'zz'); put(d, 'node_modules/q/i.js'); put(d, 'dist/o.js')
    const out = execFileSync('sh', ['-c', remoteCmd()], { cwd: d, encoding: 'utf8' })
    const remoteSnap = parseRemote(out), local = await snapLocal(d)
    assert.deepEqual([...remoteSnap.files.keys()].sort(), ['a b.txt', 'src/z.ts'])
    assert.deepEqual(diffSnaps(local, remoteSnap), { added: [], changed: [], deleted: [], capped: false }) // same size:mtime signature either way
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
  // both stat dialects parse
  assert.deepEqual([...parseRemote('5 1700000000 ./gnu/x\n7 1700000001 ./bsd y').files.entries()], [['gnu/x', '5:1700000000'], ['bsd y', '7:1700000001']])
})

test('report-back text for a plain folder uses the file counts, never git words', () => {
  const r = { at: 1, plain: { added: 1, changed: 3, deleted: 0 }, filesChanged: 4 }
  assert.equal(measuredLine(r), 'Measured: changed 3 files, added 1 (not a git folder).')
  assert.equal(plainFacts(r), 'Changed 3 files, added 1.')
  assert.equal(plainFacts({ at: 1, plain: { added: 0, changed: 0, deleted: 0 } }), 'No files changed.')
  assert.match(plainFacts({ at: 1, plain: { added: 2, changed: 0, deleted: 1 } }), /^Added 2 files|Added 2, deleted 1/i)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const rec = { id: 's1', agentId: ctx.agents.ensureMain().id, repoId: 'r1', cwd: '/x', title: 'T', prompt: 'p', vcs: 'none', result: r, state: 'idle', live: false, source: 'user' } as unknown as Rec
    const t = noticeText(ctx, rec, 'finished its turn')
    assert.match(t, /Measured: changed 3 files, added 1/)
    assert.doesNotMatch(t, /commit|branch|pull request/i)
  } finally { cleanup() }
})

test('adding a plain folder: any existing directory, git or not, local; missing and secret folders refused', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const plain = tmp(), repo = tmp()
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    const p = (await addRepo(ctx, plain)).repo
    assert.deepEqual([p.vcs, p.base, p.path, vcsOf(p)], ['none', '', plain, 'none'])
    assert.equal((await addRepo(ctx, plain)).repo.id, p.id) // idempotent
    const g = (await addRepo(ctx, repo)).repo
    assert.deepEqual([g.vcs, vcsOf(g), g.base], [undefined, 'git', 'origin/main']) // a git record carries no marker: old records stay git
    await assert.rejects(addRepo(ctx, path.join(plain, 'nope')), /does not exist/)
    await assert.rejects(addRepo(ctx, 'relative/dir'), /absolute/)
    await assert.rejects(addRepo(ctx, root), /credentials/) // the data folder: same secret-folder rule as everywhere
    assert.equal(config(ctx).repos.length, 2)
    // re-detected when the folder changes under the record
    execFileSync('git', ['init', '-q', '-b', 'main', plain])
    assert.equal((await redetect(ctx, p)).vcs, 'git')
    assert.equal(vcsOf(config(ctx).repos.find((r) => r.id === p.id)), 'git')
  } finally { fs.rmSync(plain, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true }); cleanup() }
})

/** A paired Mac whose daemon has a plain folder and a listing that tests can change; every command is recorded. */
function mac() {
  const m = makeCtx(new FakeClaude([]))
  m.ctx.bridge.hello('mac', { label: 'Nate MacBook Pro', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: caps, platform: 'darwin' }, false)
  const cmds: string[] = []
  const disk = { listing: '10 100 ./a.txt\n20 100 ./b.txt\n' }
  m.ctx.bridge.request = (async (f: RequestFrame, o: { onFrame?: (x: ResponseFrame) => void }) => {
    const rid = (f as { requestId: string }).requestId
    if (f.type !== 'exec') throw new Error('unexpected frame')
    cmds.push(f.command)
    const out = (s: string, code = 0): ResponseFrame => { o.onFrame?.({ type: 'client', requestId: rid, stream: 'stdout', chunk: s }); return { type: 'control', requestId: rid, event: 'exit', exitCode: code } }
    if (f.command.includes('printf %s "$HOME"')) return out('/Users/nate')
    if (f.command === `test -d '${MAC_DIR}'`) return out('')
    if (f.command.startsWith('find .')) return out(disk.listing)
    return out('', 1) // no .git here, no git anywhere
  }) as never
  return { ...m, cmds, disk }
}

test('adding a plain folder on a paired computer goes through its daemon', async () => {
  const { ctx, cleanup, cmds } = mac()
  try {
    const { repo } = await addRepo(ctx, MAC_DIR, undefined, 'mac')
    assert.deepEqual([repo.path, repo.machineId, repo.vcs, repo.base, repo.label], [MAC_DIR, 'mac', 'none', '', 'notes'])
    assert.ok(cmds.every((c) => !/git (-C|rev-parse)/.test(c)), 'a plain folder is never asked git questions')
    await assert.rejects(addRepo(ctx, '/Users/nate/.ssh', undefined, 'mac'), /does not exist|credentials/)
    await assert.rejects(addRepo(ctx, '/Users/nate/missing', undefined, 'mac'), /does not exist on/)
    // a Bot asking about a folder that is only a folder gets the Allow path, not "not a git repo"
    const r = await resolveBotRepo(ctx, ctx.agents.ensureMain(), '/Users/nate/Documents/notes', 'Nate MacBook Pro')
    assert.ok('repo' in r && r.repo.vcs === 'none')
  } finally { cleanup() }
})

test('a plain folder always starts in place, with no git call, and measures files after the turn (local)', async () => {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  const d = tmp()
  put(d, 'keep.txt', 'k'); put(d, 'gone.txt', 'g')
  setup(ctx, d, { repos: [{ id: 'r1', label: 'Notes', path: d, base: '', vcs: 'none' }] })
  const fake = installFake([[init(), say('done'), done()]])
  const calls: string[][] = []
  const orig = gitEnv.execFile
  gitEnv.execFile = (async (file: string, args: string[]) => { calls.push([file, ...args]); throw new Error('git must not run') }) as never
  const origLevel = mem.level
  mem.level = () => 50
  const agentId = ctx.agents.ensureMain().id
  try {
    const rec = await create(ctx, { agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'tidy', worktree: 'new' }) as Rec
    assert.deepEqual([rec.cwd, rec.branch, rec.vcs, rec.madeWt], [d, undefined, 'none', '']) // 'new' was forced to in place
    assert.equal(rec.ship?.why, PLAIN_NOTE)
    await waitFor(() => fake.fakes.length === 1 && sessions(ctx).get(rec.id)?.state === 'idle')
    assert.equal(fake.fakes[0]!.options.cwd, d)
    // the turn-start listing was taken when the turn began; edits after it show at the end-of-turn measure
    const live = sessions(ctx).get(rec.id)!
    await settled(rec.id); await measure(ctx, live) // since P09 the end-of-turn measure can land after idle and move the baseline; take our own, then edit
    put(d, 'new.txt'); put(d, 'keep.txt', 'kkkk'); fs.rmSync(path.join(d, 'gone.txt'))
    const m = await measure(ctx, live)
    assert.deepEqual(m.result?.plain, { added: 1, changed: 1, deleted: 1 })
    assert.deepEqual(m.result?.files?.map((f) => `${f.status}:${f.path}`), ['A:new.txt', 'M:keep.txt', 'D:gone.txt'])
    assert.equal(m.result?.dirty, true)
    assert.deepEqual(calls, [], 'no git process was started for a plain folder')
    assert.equal(canCheckpoint(ctx, m), true) // turns are kept in a shadow repo outside the folder
    assert.match(NO_CHECKPOINTS, /not recorded/)
  } finally { await stop(ctx, [...sessions(ctx).list()][0]?.id ?? '').catch(() => {}); gitEnv.execFile = orig; fake.restore(); mem.level = origLevel; fs.rmSync(d, { recursive: true, force: true }); cleanup() }
})

test('a plain folder on a paired computer: worktree new is ignored, only test -d and find run, counts come from the daemon', async () => {
  const { ctx, cleanup, cmds, disk } = mac()
  setup(ctx, MAC_DIR, { repos: [{ id: 'r1', label: 'Notes', path: MAC_DIR, base: '', vcs: 'none', machineId: 'mac' }] })
  const fake = installFake([[init(), say('hi'), done()]])
  const origSpawn = remote.spawn
  remote.spawn = ((_b: unknown, _o: RemoteSpawnOpts) => ({})) as never
  const origLevel = mem.level
  mem.level = () => 50
  const agentId = ctx.agents.ensureMain().id
  try {
    const rec = await create(ctx, { agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'go', machineId: 'mac', worktree: 'new' }) as Rec
    assert.deepEqual([rec.remote, rec.cwd, rec.vcs, rec.branch], [true, MAC_DIR, 'none', undefined])
    await waitFor(() => cmds.some((c) => c.startsWith('find .')))
    disk.listing = '10 100 ./a.txt\n25 200 ./b.txt\n5 100 ./c.txt\n' // b changed, a unchanged, c added
    const m = await measure(ctx, sessions(ctx).get(rec.id)!)
    assert.deepEqual(m.result?.plain, { added: 1, changed: 1, deleted: 0 })
    assert.ok(cmds.every((c) => !/^git |git -C/.test(c)), `no git command was sent: ${cmds.join(' | ')}`)
  } finally { await stop(ctx, [...sessions(ctx).list()][0]?.id ?? '').catch(() => {}); remote.spawn = origSpawn; fake.restore(); mem.level = origLevel; cleanup() }
})

test('UI logic: a plain folder offers only the current folder and says why', () => {
  const plain = { vcs: 'none' as const }
  assert.deepEqual([isPlainFolder(plain), isPlainFolder({}), isPlainFolder(undefined)], [true, false, false])
  assert.deepEqual(workspacesFor(plain), ['current'])
  assert.deepEqual(workspacesFor({}), ['current', 'new'])
  assert.equal(effectiveWorkspace(plain, 'new'), 'current')
  assert.equal(effectiveWorkspace({ vcs: 'git' }, 'new'), 'new')
  assert.equal(PLAIN_NOTE, 'Not a git folder: works in place, no branches or pull requests')
})
