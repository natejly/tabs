import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

// Two throwaway servers: A is "the Mac" (the control plane), B is "the Linux box" (it owns the session). A is stopped while B finishes a turn.
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const kids = new Map<string, ChildProcess>()
const free = (): Promise<number> => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)) }) })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Srv { port: number; root: string; url: string; token: string }
async function boot(name: string, s: { port: number; root: string }): Promise<Srv> {
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], { cwd: serverDir, stdio: 'ignore', env: { ...process.env, PORT: String(s.port), BOATHOUSE_DATA_ROOT: s.root, HOME: s.root, BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_INSTANCE_NAME: name } })
  kids.set(name, child)
  const url = `http://127.0.0.1:${s.port}`
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${url}/health`)).ok) break } catch { /* not up yet */ } await sleep(200) }
  const token = JSON.parse(fs.readFileSync(path.join(s.root, 'server.json'), 'utf8')).token as string
  return { ...s, url, token }
}
const stop = async (name: string) => { const k = kids.get(name); if (!k) return; k.kill('SIGTERM'); await new Promise((r) => { k.once('exit', r); setTimeout(r, 4000) }); kids.delete(name) }
const api = async (s: Srv, method: string, p: string, body?: unknown, token = s.token) => {
  const r = await fetch(s.url + p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: r.status, body: (await r.json().catch(() => null)) as any }
}
const until = async <T>(f: () => Promise<T | undefined | false>, ms = 20_000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await sleep(250) } }

describe('control plane: a session started from A on B is owned by B', { timeout: 180_000 }, () => {
  const roots = [fs.mkdtempSync(path.join(os.tmpdir(), 'cp-a-')), fs.mkdtempSync(path.join(os.tmpdir(), 'cp-b-'))]
  after(async () => { await stop('A'); await stop('B'); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }) })

  it('start on B from A, survive A being closed, pick it back up', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-work-')); roots.push(work) // a plain folder on B (no git needed)
    const [pa, pb] = [await free(), await free()]
    const B = await boot('B', { port: pb, root: roots[1]! })
    let A = await boot('A', { port: pa, root: roots[0]! })

    // B mints a code-only owner code; A links with it.
    const code = (await api(B, 'POST', '/api/devices/pair/start', { url: B.url, grant: 'owner', scope: 'code' })).body.code as string
    const linked = await api(A, 'POST', '/api/claude-code/peers', { code, url: B.url, name: 'Linux' })
    assert.equal(linked.status, 200, JSON.stringify(linked.body))
    assert.equal(linked.body.name, 'Linux')
    assert.ok(!JSON.stringify(linked.body).includes('token'))

    // The link is scoped: its token on B reaches code sessions only.
    const dev = (await api(B, 'GET', '/api/devices')).body.find((d: any) => d.scope === 'code')
    assert.ok(dev, 'B lists the linked server as a code-scoped device')

    // A's machine picker offers B's computer; a start there is created on B.
    const machines = await until(async () => { const m = (await api(A, 'GET', '/api/claude-code/machines')).body; return m.machines.find((x: any) => x.peerId && x.canRun) ? m : undefined })
    const target = machines.machines.find((x: any) => x.peerId)
    const started = await api(A, 'POST', '/api/claude-code/sessions', { machineId: target.id, path: work, workspace: 'current', engine: 'claude-code', prompt: 'hello from the control plane' })
    assert.equal(started.status, 200, JSON.stringify(started.body))
    const id = started.body.id as string
    assert.ok((await api(B, 'GET', `/api/claude-code/sessions/${id}`)).body?.id === id, 'the session lives on B')
    assert.equal((await api(A, 'GET', '/api/claude-code/sessions')).body.find((s: any) => s.id === id)?.peer?.label, 'Linux')
    const none = await fetch(`${A.url}/api/claude-code/sessions/${id}/send`, { method: 'POST', headers: { authorization: `Bearer ${A.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'first through A' }) })
    assert.equal(none.status, 200)

    // The Mac closes. B keeps the session and finishes a turn.
    await stop('A')
    const sent = await api(B, 'POST', `/api/claude-code/sessions/${id}/send`, { text: 'while A is closed' })
    assert.equal(sent.status, 200, JSON.stringify(sent.body))
    await until(async () => (await api(B, 'GET', `/api/claude-code/sessions/${id}/events?after=0&limit=500`)).body?.some((e: any) => JSON.stringify(e).includes('Fake session got: while A is closed')))

    // The Mac comes back: it lists the session and shows the whole transcript, including the turn done while it was away.
    A = await boot('A', { port: pa, root: roots[0]! })
    const row = await until(async () => (await api(A, 'GET', '/api/claude-code/sessions')).body.find((s: any) => s.id === id))
    assert.equal(row.peer.label, 'Linux')
    const evs = (await api(A, 'GET', `/api/claude-code/sessions/${id}/events?after=0&limit=500`)).body as unknown[]
    const text = JSON.stringify(evs)
    assert.ok(text.includes('first through A') && text.includes('while A is closed'), 'transcript has the turns before and during the outage')

    // It can steer: a message sent through A is delivered by B.
    assert.equal((await api(A, 'POST', `/api/claude-code/sessions/${id}/send`, { text: 'back on A' })).status, 200)
    await until(async () => JSON.stringify((await api(B, 'GET', `/api/claude-code/sessions/${id}/events?after=0&limit=500`)).body).includes('Fake session got: back on A'))

    // The live stream resumes from a cursor through A.
    const s = await fetch(`${A.url}/api/claude-code/sessions/${id}/events/stream?after=0`, { headers: { authorization: `Bearer ${A.token}`, accept: 'text/event-stream' }, signal: AbortSignal.timeout(5000) })
    assert.equal(s.status, 200)
    const first = await s.body!.getReader().read()
    assert.ok(new TextDecoder().decode(first.value).length > 0)

    // Revoke on B ends the link; A says so and B refuses the token.
    assert.equal((await api(B, 'DELETE', `/api/devices/${dev.id}`)).status, 200)
    const gone = await until(async () => (await api(A, 'GET', '/api/claude-code/peers')).body[0]?.online === false && (await api(A, 'GET', '/api/claude-code/peers')).body[0], 15_000)
    assert.match(gone.error, /Link it again/)
  })
})
