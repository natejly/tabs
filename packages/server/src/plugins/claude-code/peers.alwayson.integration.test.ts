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


// Always-on ownership, symmetric: a session that runs on a computer is owned by the server ON that computer. Any server can host, any server can view; roles are not tied to an OS.
// Three throwaway servers (alpha, beta, gamma), each with its own port and data root. Run in both directions (alpha hosts / beta views, beta hosts / alpha views), plus a third viewer.
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ao-'))
const events = (s: Srv, id: string) => api(s, 'GET', `/api/claude-code/sessions/${id}/events?after=0&limit=500`).then((r) => JSON.stringify(r.body))

async function link(viewer: Srv, host: Srv, name: string) {
  const code = (await api(host, 'POST', '/api/devices/pair/start', { url: host.url, grant: 'owner', scope: 'code' })).body.code as string
  const r = await api(viewer, 'POST', '/api/claude-code/peers', { code, url: host.url, name })
  assert.equal(r.status, 200, JSON.stringify(r.body))
}
const hostMachine = (viewer: Srv) => until(async () => (await api(viewer, 'GET', '/api/claude-code/machines')).body.machines.find((x: any) => x.peerId && x.canRun))

for (const [hostName, viewName] of [['alpha', 'beta'], ['beta', 'alpha']] as const) {
  describe(`${hostName} hosts, ${viewName} views (third server gamma also views)`, { timeout: 240_000 }, () => {
    const roots = { alpha: mk(), beta: mk(), gamma: mk() }
    const work = mk()
    after(async () => { for (const n of ['alpha', 'beta', 'gamma']) await stop(`${hostName}-${n}`); for (const r of [...Object.values(roots), work]) fs.rmSync(r, { recursive: true, force: true }) })

    it('the host owns the session; the viewer is closed while it works and raises an approval; the viewer comes back, catches up, and approving from it continues the session on the host', async () => {
      const ports = { alpha: await free(), beta: await free(), gamma: await free() }
      const bootN = (n: 'alpha' | 'beta' | 'gamma') => boot(`${hostName}-${n}`, { port: ports[n], root: roots[n] })
      const H = await bootN(hostName); let V = await bootN(viewName); const G = await bootN('gamma')
      await link(V, H, hostName); await link(G, H, hostName)
      const target = await hostMachine(V)
      const started = await api(V, 'POST', '/api/claude-code/sessions', { machineId: target.id, path: work, workspace: 'current', engine: 'claude-code', prompt: 'first step' })
      assert.equal(started.status, 200, JSON.stringify(started.body))
      const id = started.body.id as string
      assert.equal((await api(H, 'GET', `/api/claude-code/sessions/${id}`)).body?.id, id, 'created on the host')
      assert.equal((await api(V, 'GET', '/api/claude-code/sessions')).body.find((s: any) => s.id === id)?.peer?.label, hostName, 'the viewer sees it as a remote session')
      assert.ok(await until(async () => (await api(G, 'GET', '/api/claude-code/sessions')).body.some((s: any) => s.id === id)), 'a third server sees it too')

      // the viewer closes entirely
      await stop(`${hostName}-${viewName}`)
      assert.equal((await api(H, 'POST', `/api/claude-code/sessions/${id}/send`, { text: 'second step' })).status, 200)
      await until(async () => (await events(H, id)).includes('Fake session got: second step'))
      assert.equal((await api(H, 'POST', `/api/claude-code/sessions/${id}/send`, { text: 'third step needs approval' })).status, 200)
      const card = await until(async () => (await api(H, 'GET', `/api/claude-code/sessions/${id}/approval`)).body)
      assert.ok(card.approvalId, 'the host holds the approval with the viewer down')
      await sleep(1500) // it simply waits: no timeout, no pause
      assert.equal((await api(H, 'GET', `/api/claude-code/sessions/${id}`)).body.state, 'waiting')

      // the viewer returns: catches up on the transcript and shows the approval
      V = await bootN(viewName)
      const row = await until(async () => (await api(V, 'GET', '/api/claude-code/sessions')).body.find((s: any) => s.id === id))
      assert.equal(row.peer.label, hostName)
      assert.ok((await events(V, id)).includes('Fake session got: second step'), 'transcript caught up')
      const shown = await until(async () => (await api(V, 'GET', `/api/claude-code/sessions/${id}/approval`)).body)
      assert.equal(shown.approvalId, card.approvalId, 'the same card is shown on the viewer')
      const peerId = (await api(V, 'GET', '/api/claude-code/peers')).body[0].id
      const ok = await api(V, 'POST', `/api/claude-code/peers/${peerId}/relay/api/approvals/${card.approvalId}/resolve`, { resolution: 'allow-once', actionHash: shown.actionHash })
      assert.equal(ok.status, 200, JSON.stringify(ok.body))
      await until(async () => (await events(H, id)).includes('Fake tool allowed'))
    })
  })
}

describe('accepting a moved session', { timeout: 120_000 }, () => {
  const root = mk(); const work = mk()
  after(async () => { await stop('acc'); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }) })
  it('arrives idle with its id and transcript, and its next message resumes it by id (one process)', async () => {
    const S = await boot('acc', { port: await free(), root })
    const evs = [{ seq: 1, at: 10, kind: 'note', text: 'Owner: before the move' }, { seq: 2, at: 20, kind: 'text', text: 'an answer from the old server' }]
    const r = await api(S, 'POST', '/api/claude-code/accept-session', { id: 'moved-1', path: work, sdkSessionId: 'sdk-old', rec: { title: 'Moved one', costUsd: 1.5, turns: 3 }, events: evs, wasRunning: false })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const s = (await api(S, 'GET', '/api/claude-code/sessions/moved-1')).body
    assert.equal(s.id, 'moved-1'); assert.equal(s.state, 'idle'); assert.equal(s.live, false); assert.equal(s.title, 'Moved one'); assert.equal(s.sdkSessionId, 'sdk-old')
    const got = JSON.stringify((await api(S, 'GET', '/api/claude-code/sessions/moved-1/events?after=0&limit=50')).body)
    assert.ok(got.includes('before the move') && got.includes('an answer from the old server'), 'history kept, in order')
    assert.equal((await api(S, 'POST', '/api/claude-code/accept-session', { id: 'moved-1', path: work, sdkSessionId: 'sdk-old', rec: {}, events: [], wasRunning: false })).status, 409, 'never two owners')
    assert.equal((await api(S, 'POST', '/api/claude-code/sessions/moved-1/send', { text: 'continue here' })).status, 200)
    await until(async () => (await api(S, 'GET', '/api/claude-code/sessions/moved-1/events?after=0&limit=100')).body?.some((e: any) => JSON.stringify(e).includes('continue here')))
  })
})

describe('auto-link through a daemon', { timeout: 120_000 }, () => {
  const root = mk()
  after(async () => { await stop('auto'); fs.rmSync(root, { recursive: true, force: true }) })
  it('a computer with a daemon here and a server of its own is linked from the daemon\'s own offer; its row then stands for that computer', async () => {
    const { makeCtx, FakeClaude } = await import('../../testutil.js')
    const { linkMachine, candidates } = await import('./autolink.js')
    const { listCodeMachines } = await import('./machines.js')
    const H = await boot('auto', { port: await free(), root })
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      ctx.bridge.hello('m-host', { label: 'host-box', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'linux' } as never, false)
      const asked: string[] = []
      ctx.bridge.request = (async (f: { type: string; authorizedBy?: string }) => {
        asked.push(`${f.type}:${f.authorizedBy}`)
        const code = (await api(H, 'POST', '/api/devices/pair/start', { url: H.url, grant: 'owner', scope: 'code' })).body.code as string // what the daemon does with its own server's token
        return { type: 'link', requestId: 'r', port: H.port, addrs: ['192.0.2.9', '127.0.0.1'], code }
      }) as never
      assert.deepEqual(candidates(['192.0.2.9', '127.0.0.1', '100.64.0.5'], 4000), ['http://100.64.0.5:4000', 'http://127.0.0.1:4000'], 'plain LAN http is never used; tailnet first, loopback last')
      const p = await linkMachine(ctx, 'm-host', 'test')
      assert.ok(p, 'linked'); assert.deepEqual(asked, ['link_offer:approval'])
      const m = listCodeMachines(ctx).machines.find((x) => x.id === 'm-host')!
      assert.equal(m.peerId, p!.id, 'the daemon row is now owned by that computer\'s server')
      assert.equal((await linkMachine(ctx, 'm-host', 'test'))?.id, p!.id); assert.equal(asked.length, 1, 'linked once')
    } finally { cleanup() }
  })
})

describe('linking needs one yes per computer', { timeout: 120_000 }, () => {
  const root = mk()
  after(async () => { await stop('yes'); fs.rmSync(root, { recursive: true, force: true }) })
  it('the background link waits for the owner\'s confirmation; afterwards it links without anyone', async () => {
    const { makeCtx, FakeClaude } = await import('../../testutil.js')
    const { linkSoon } = await import('./autolink.js')
    const { confirmLink } = await import('./automove.js')
    const { listCodeMachines } = await import('./machines.js')
    const H = await boot('yes', { port: await free(), root })
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      ctx.bridge.hello('m-two', { label: 'box-two', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'linux' } as never, false)
      let asked = 0
      ctx.bridge.request = (async () => { asked++; const code = (await api(H, 'POST', '/api/devices/pair/start', { url: H.url, grant: 'owner', scope: 'code' })).body.code as string; return { type: 'link', requestId: 'r', port: H.port, addrs: ['127.0.0.1'], code } }) as never
      linkSoon(ctx, listCodeMachines(ctx).machines); await sleep(500)
      assert.equal(asked, 0, 'no yes, no link')
      confirmLink(ctx, 'm-two')
      linkSoon(ctx, listCodeMachines(ctx).machines)
      await until(async () => listCodeMachines(ctx).machines.find((m) => m.id === 'm-two')?.peerId)
      assert.equal(asked, 1)
    } finally { cleanup() }
  })
})
