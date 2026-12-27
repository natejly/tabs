// A session on a paired computer: diff, commits, files, file preview and the @ list read through that computer's daemon (exec frames), never the server's fs or git.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { codeRoutes } from './routes.js'
import { config, saveConfig, sessions, type Rec } from './store.js'
import { done as fin, init, installFake, newRec, say } from './fakesdk.js'
import { mem } from './memory.js'
import { startSession, stop } from './runner.js'

const caps = { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } as const

/** A paired Linux box whose daemon runs each exec frame in a real shell at the frame's cwd (a temp repo stands in for its disk) and records every frame. */
function rig() {
  const m = makeCtx(new FakeClaude([]))
  const { ctx } = m
  ctx.bridge.hello('box', { label: 'sliger-ubuntu', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: caps, platform: 'linux' }, false)
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rfiles-')))
  const g = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.email=a@b.c', '-c', 'user.name=t', ...a], { encoding: 'utf8' })
  g('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); fs.mkdirSync(path.join(dir, 'src')); fs.writeFileSync(path.join(dir, 'src', 'x.ts'), 'export {}\n'); fs.writeFileSync(path.join(dir, '.env'), 'SECRET=1\n')
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '.env\n'); g('add', 'a.txt', 'src'); g('commit', '-q', '-m', 'first')
  const base = g('rev-parse', 'HEAD').trim()
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n'); g('commit', '-qam', 'second'); fs.writeFileSync(path.join(dir, 'new.txt'), 'fresh\n')
  const frames: RequestFrame[] = []
  m.ctx.bridge.request = async (frame: RequestFrame, o: { machineId?: string; onFrame?: (f: ResponseFrame) => void }) => {
    frames.push(frame)
    assert.equal(o.machineId, 'box', 'remote work goes to the session\'s computer')
    if (frame.type !== 'exec') throw new Error(`unexpected frame ${frame.type}`)
    const r = spawnSync('sh', ['-c', frame.command], { cwd: frame.cwd, encoding: 'utf8' })
    o.onFrame?.({ type: 'client', requestId: frame.requestId, stream: 'stdout', chunk: r.stdout } as ResponseFrame)
    return { type: 'control', requestId: frame.requestId, event: 'exit', exitCode: r.status } as ResponseFrame
  }
  const rec: Rec = { id: 's1', agentId: 'a', repoId: 'r1', cwd: dir, title: 't', prompt: 'p', source: 'user', state: 'stopped', live: false, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, machineId: 'box', remote: true, result: { baseSha: base, base: 'main' } as Rec['result'] }
  sessions(ctx).put(rec)
  const cfg = config(ctx)
  saveConfig(ctx, { ...cfg, repos: [...cfg.repos, { id: 'r1', label: 'r', path: dir, base: 'main', machineId: 'box' }] })
  const app = new Hono()
  app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: 'owner' }); await next() })
  app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 404))
  codeRoutes(app, ctx)
  const get = async (p: string) => { const r = await app.request(`/api/claude-code${p}`); return { status: r.status, j: (await r.json()) as any } }
  return { ctx, app, get, frames, base, dir, done: () => { m.cleanup(); fs.rmSync(dir, { recursive: true, force: true }) } }
}
const allExec = (frames: RequestFrame[]) => frames.length > 0 && frames.every((f) => f.type === 'exec')

test('diff of a session on another computer runs git there: committed, uncommitted-new and untracked files', async () => {
  const r = rig()
  try {
    const d = await r.get('/sessions/s1/diff')
    assert.equal(d.status, 200)
    assert.deepEqual(d.j.files.map((f: { path: string; status: string }) => `${f.status}:${f.path}`).sort(), ['?:new.txt', 'M:a.txt'])
    assert.match(d.j.files.find((f: { path: string }) => f.path === 'a.txt').patch, /\+two/)
    assert.match(d.j.files.find((f: { path: string }) => f.path === 'new.txt').patch, /\+fresh/)
    assert.ok(allExec(r.frames) && r.frames.some((f) => f.type === 'exec' && /merge-base/.test(f.command)))
  } finally { r.done() }
})

test('commits and one commit\'s diff for a remote session go through exec', async () => {
  const r = rig()
  try {
    const c = await r.get('/sessions/s1/commits')
    assert.equal(c.status, 200)
    assert.deepEqual(c.j.commits.map((x: { subject: string }) => x.subject), ['second'])
    const one = await r.get(`/sessions/s1/diff/commit/${c.j.commits[0].sha}`)
    assert.equal(one.status, 200)
    assert.deepEqual(one.j.files.map((f: { path: string }) => f.path), ['a.txt'])
    assert.ok(allExec(r.frames))
    const ck = await r.get('/sessions/s1/checkpoints') // turn checkpoints are local git refs: a plain "none", not an error
    assert.deepEqual([ck.status, ck.j.turns, typeof ck.j.none], [200, [], 'string'])
  } finally { r.done() }
})

test('files list and file preview of a remote session read over exec; secrets and .. stay out', async () => {
  const r = rig()
  try {
    const top = await r.get('/sessions/s1/files')
    assert.equal(top.status, 200)
    assert.deepEqual(top.j.entries.map((e: { name: string; kind: string; blocked?: boolean }) => `${e.kind}:${e.name}${e.blocked ? '!' : ''}`), ['dir:src', 'file:.env!', 'file:a.txt', 'file:new.txt']) // .git is never listed
    const sub = await r.get('/sessions/s1/files?path=src')
    assert.deepEqual(sub.j.entries.map((e: { path: string }) => e.path), ['src/x.ts'])
    const f = await r.get('/sessions/s1/file?path=a.txt')
    assert.equal(f.status, 200)
    assert.deepEqual([f.j.text, f.j.binary, f.j.version], ['one\ntwo\n', false, undefined]) // no version: read-only
    assert.equal((await r.get('/sessions/s1/file?path=.env')).status, 403)
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rout-'))
    fs.writeFileSync(path.join(out, 'secret.txt'), 'outside\n'); fs.symlinkSync(path.join(out, 'secret.txt'), path.join(r.dir, 'lnk.txt')); fs.symlinkSync(out, path.join(r.dir, 'lnkdir')); fs.symlinkSync(path.join(r.dir, '.env'), path.join(r.dir, 'envlnk'))
    assert.equal((await r.get('/sessions/s1/file?path=lnk.txt')).status, 403) // a link out of the worktree is never read
    assert.equal((await r.get('/sessions/s1/files?path=lnkdir')).status, 403)
    assert.equal((await r.get('/sessions/s1/file?path=envlnk')).status, 403) // a link to a secret inside it
    assert.equal((await r.get('/sessions/s1/file?path=a.txt')).status, 200)
    assert.equal((await r.get('/sessions/s1/file?path=../etc/passwd')).status, 400)
    assert.equal((await r.get('/sessions/s1/files?path=..')).status, 400)
    assert.ok(allExec(r.frames))
  } finally { r.done() }
})

test('a link to a folder on another computer is a folder, and one to a secret folder stays shut', async () => {
  const r = rig()
  try {
    fs.mkdirSync(path.join(r.dir, '.aws')); fs.writeFileSync(path.join(r.dir, '.aws', 'config'), 'k\n')
    for (const [name, to] of [['linkdir', 'src'], ['link.ts', 'src/x.ts'], ['gone', 'nowhere'], ['keys', '.aws']] as const) fs.symlinkSync(to, path.join(r.dir, name))
    const top = await r.get('/sessions/s1/files')
    assert.deepEqual(top.j.entries.map((e: { name: string; kind: string }) => `${e.kind}:${e.name}`), ['dir:keys', 'dir:linkdir', 'dir:src', 'file:.env', 'file:a.txt', 'file:gone', 'file:link.ts', 'file:new.txt'])
    const sub = await r.get('/sessions/s1/files?path=linkdir')
    assert.deepEqual([sub.status, sub.j.entries.map((e: { path: string }) => e.path)], [200, ['linkdir/x.ts']])
    assert.equal((await r.get('/sessions/s1/files?path=keys')).status, 403)
    assert.ok(allExec(r.frames))
  } finally { r.done() }
})

test('the @ list of a repo on another computer is read there', async () => {
  const r = rig()
  try {
    const f = await r.get('/repos/r1/files?q=txt')
    assert.equal(f.status, 200, JSON.stringify(f.j))
    assert.deepEqual(f.j.files.sort(), ['a.txt', 'new.txt'])
    assert.ok(allExec(r.frames))
  } finally { r.done() }
})

test('branch list and details of a remote session come from that computer', async () => {
  const r = rig()
  try {
    const b = await r.get('/sessions/s1/branches')
    assert.deepEqual([b.status, b.j.current, b.j.branches], [200, 'main', ['main']])
    const d = await r.get('/sessions/s1/details')
    assert.deepEqual([d.j.remote, d.j.branch, d.j.editors], [true, 'main', []])
    assert.ok(allExec(r.frames))
  } finally { r.done() }
})

test('media and @files reach a session on another computer: the picture rides the message itself, the @file is read on that computer', async () => {
  const r = rig()
  const fake = installFake([[init(), say('hi'), fin()]])
  const orig = mem.level
  mem.level = () => 50
  try {
    const agentId = r.ctx.agents.ensureMain().id
    const s = newRec(agentId, r.dir, { id: 's2', origin: 'user', bots: [agentId], machineId: 'box', remote: true, branch: 'main' })
    await startSession(r.ctx, s)
    await new Promise((ok) => setTimeout(ok, 50))
    assert.ok(fake.fakes[0]?.options.spawnClaudeCodeProcess, 'its claude runs on the box')
    fs.writeFileSync(path.join(r.dir, 'only-here.txt'), 'x') // ignored there: never read
    fs.appendFileSync(path.join(r.dir, '.git', 'info', 'exclude'), 'only-here.txt\n')
    const list = await r.get('/sessions/s2/mentions?q=txt')
    assert.deepEqual(list.j.files.sort(), ['a.txt', 'new.txt'], 'the @ list is the box\'s')
    const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('0000000d49484452000000010000000108060000001f15c489', 'hex'), Buffer.from('0000000049454e44ae426082', 'hex')])
    const up = await r.app.request('/api/claude-code/sessions/s2/attachments?name=shot.png', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(PNG) })
    const a = await up.json() as { id: string }
    r.frames.length = 0
    const send = await r.app.request('/api/claude-code/sessions/s2/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'look', attachments: [a.id], files: ['a.txt'] }) })
    assert.equal(send.status, 200, await send.clone().text())
    const content = fake.fakes[0]!.pushed.at(-1)!.message.content as { type: string; text?: string; source?: { media_type: string; data: string } }[]
    assert.match(content[0]!.text!, /<file path="a.txt">\none\ntwo\n\n<\/file>/)
    assert.equal(content[1]!.type, 'image'); assert.equal(content[1]!.source!.media_type, 'image/png'); assert.equal(content[1]!.source!.data, PNG.toString('base64')) // the bytes, never a path on this server
    assert.ok(!JSON.stringify(content).includes('code-attachments'))
    assert.ok(allExec(r.frames) && r.frames.length > 0, 'the @file came over exec')
    for (const bad of ['.env', 'only-here.txt', '../x', '/etc/passwd']) {
      const res = await r.app.request('/api/claude-code/sessions/s2/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x', files: [bad] }) })
      assert.ok([400, 403].includes(res.status), `${bad} -> ${res.status}`)
    }
  } finally {
    await stop(r.ctx, 's2').catch(() => {})
    fake.restore(); mem.level = orig; r.done()
  }
})

test('a remote diff never runs the repo external diff program, and every diff frame says so', async () => {
  const r = rig()
  try {
    const marker = path.join(r.dir, '..', `extmark-${path.basename(r.dir)}`)
    const prog = path.join(r.dir, '..', `extprog-${path.basename(r.dir)}.sh`)
    fs.writeFileSync(prog, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
    execFileSync('git', ['-C', r.dir, 'config', 'diff.external', prog])
    const d = await r.get('/sessions/s1/diff')
    assert.match(d.j.files.find((f: { path: string }) => f.path === 'a.txt').patch, /\+two/)
    assert.equal(fs.existsSync(marker), false, 'the repo external diff program ran')
    assert.ok(r.frames.filter((f) => f.type === 'exec' && /\s'?diff'?\s/.test(f.command)).every((f) => f.type === 'exec' && /--no-ext-diff/.test(f.command)))
    fs.rmSync(prog, { force: true })
  } finally { r.done() }
})
