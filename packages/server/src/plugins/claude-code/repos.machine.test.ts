import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { browse } from './routes.machines.js'
import { addRepo, isRepoOn, matchRepo, resolveRepo } from './repos.js'
import { config } from './store.js'

const caps = { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } as const
const GONE = '/Users/nate/not-on-the-server/proj'
const PLAIN = '/Users/nate/Documents/notes'

/** A paired Mac whose daemon answers exec and ls from a tiny fake disk; every frame it sees is recorded. */
function pairMac() {
  const m = makeCtx(new FakeClaude([]))
  m.ctx.bridge.hello('mac', { label: 'Nate MacBook Pro', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: caps, platform: 'darwin' }, false)
  const frames: RequestFrame[] = []
  m.ctx.bridge.request = async (frame: RequestFrame, o: { machineId?: string; onFrame?: (f: ResponseFrame) => void }) => {
    frames.push(frame)
    assert.equal(o.machineId, 'mac', 'remote work goes to the picked computer')
    const rid = (frame as { requestId: string }).requestId
    if (frame.type === 'ls') return { type: 'file', requestId: rid, path: frame.path, entries: [{ name: 'proj', type: 'directory', size: 0 }, { name: '.git', type: 'directory', size: 0 }, { name: 'notes.txt', type: 'file', size: 1 }, { name: '.cache', type: 'directory', size: 0 }] } as ResponseFrame
    if (frame.type !== 'exec') throw new Error('unexpected frame')
    const out = (s: string, code = 0): ResponseFrame => { o.onFrame?.({ type: 'client', requestId: rid, stream: 'stdout', chunk: s }); return { type: 'control', requestId: rid, event: 'exit', exitCode: code } }
    if (frame.command.includes('printf %s "$HOME"')) return out('/Users/nate')
    if (frame.command.startsWith(`test -e '${GONE}/.git'`) || frame.command === `test -d '${GONE}'`) return out('')
    if (frame.command === `test -d '${PLAIN}'`) return out('')
    if (frame.command.startsWith('test -e') || frame.command.startsWith('test -d')) return out('', 1)
    if (frame.command.includes('rev-parse --show-toplevel')) return out(`${GONE}\n`)
    if (frame.command.includes('symbolic-ref')) return out('origin/main\n')
    if (frame.command.includes('--abbrev-ref')) return out('main\n')
    return out('', 1)
  }
  return { ...m, frames }
}

test('adding a repo on a paired computer validates through its daemon, never the server disk', async () => {
  const { ctx, cleanup, frames } = pairMac()
  try {
    assert.equal(fs.existsSync(GONE), false)
    const { repo } = await addRepo(ctx, GONE, undefined, 'mac')
    assert.deepEqual([repo.path, repo.machineId, repo.label, repo.base], [GONE, 'mac', 'proj', 'origin/main'])
    assert.ok(frames.length >= 2 && frames.every((f) => f.type === 'exec'))
    assert.equal((await addRepo(ctx, GONE, undefined, 'mac')).repo.id, repo.id) // idempotent
    assert.equal(config(ctx).repos.length, 1)
    await assert.rejects(addRepo(ctx, '/Users/nate/nope', undefined, 'mac'), /does not exist on/)
    await assert.rejects(addRepo(ctx, GONE), /does not exist/) // the same path on the server is a different (missing) folder
  } finally { cleanup() }
})

test('the same path on two computers is two repos', async () => {
  const { ctx, root, cleanup } = pairMac()
  try {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'r-'))) // outside the test data root, which the secret-folder rule refuses
    execFileSync('git', ['init', '-q', dir])
    const local = (await addRepo(ctx, dir)).repo
    assert.equal(local.machineId, undefined)
    const remote = (await addRepo(ctx, GONE, undefined, 'mac')).repo
    assert.notEqual(local.id, remote.id)
    assert.equal(matchRepo(ctx, GONE, 'mac')?.id, remote.id)
    assert.equal(matchRepo(ctx, GONE), undefined) // not on the server
    assert.equal(matchRepo(ctx, dir)?.id, local.id)
    assert.equal(matchRepo(ctx, dir, 'mac'), undefined)
  } finally { cleanup() }
})

test('a Bot naming a folder is checked on the computer the repo lives on', async () => {
  const { ctx, cleanup, frames } = pairMac()
  try {
    assert.equal(await isRepoOn(ctx, 'mac', GONE), true)
    assert.equal(await isRepoOn(ctx, 'mac', 'relative/x'), false)
    const r = await resolveRepo(ctx, ctx.agents.ensureMain().id, GONE, 'mac')
    assert.deepEqual('unapproved' in r && r.unapproved.path, GONE)
    assert.ok(frames.length)
  } finally { cleanup() }
})

test('folder browsing: the server through its disk, a paired computer through its daemon ls', async () => {
  const { ctx, root, cleanup, frames } = pairMac()
  try {
    const dir = fs.mkdtempSync(path.join(root, 'b-'))
    fs.mkdirSync(path.join(dir, 'repo', '.git'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'plain'))
    fs.mkdirSync(path.join(dir, '.hidden'))
    const s = await browse(ctx, undefined, dir)
    assert.deepEqual(s.dirs, [{ name: 'plain', repo: false }, { name: 'repo', repo: true }])
    assert.equal(s.home, os.homedir())
    assert.equal(frames.length, 0) // the daemon was never asked
    const r = await browse(ctx, 'mac', undefined)
    assert.equal(r.home, '/Users/nate')
    assert.equal(r.path, '/Users/nate')
    assert.deepEqual(r.dirs.map((d) => d.name), ['proj']) // directories only, hidden ones left out
    assert.equal(r.repo, true) // its own .git
    assert.equal(r.parent, '/Users')
    assert.ok(frames.some((f) => f.type === 'ls'))
  } finally { cleanup() }
})
