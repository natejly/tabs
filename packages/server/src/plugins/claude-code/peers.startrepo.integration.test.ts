import assert from 'node:assert/strict'
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { ownerStartRoutes } from './ownerstart.js'

// "alpha" is the owner's computer (in process, with a pretend daemon for beta's computer that runs commands on this disk); "beta" is a real second server. A repo
// registered on beta through that daemon, then started from alpha, must start on beta in that folder (it used to be refused as "a repo from this computer").
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const kids = new Map<string, ChildProcess>()
const free = (): Promise<number> => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)) }) })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async <T>(f: () => Promise<T | undefined | false>, ms = 20_000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await sleep(250) } }

describe('start from alpha on a repo registered on beta through its daemon', { timeout: 180_000 }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-beta-'))
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-work-'))
  after(async () => { const k = kids.get('beta'); if (k) { k.kill('SIGTERM'); await new Promise((r) => { k.once('exit', r); setTimeout(r, 4000) }) } fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }) })

  it('translates the repo id into beta\'s folder; refuses another computer\'s repo; takes a browsed path', async () => {
    const port = await free()
    const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], { cwd: serverDir, stdio: 'ignore', env: { ...process.env, PORT: String(port), BOATHOUSE_DATA_ROOT: root, HOME: root, BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_INSTANCE_NAME: 'beta' } })
    kids.set('beta', child)
    const url = `http://127.0.0.1:${port}`
    for (let i = 0; i < 150; i++) { try { if ((await fetch(`${url}/health`)).ok) break } catch { /* not up */ } await sleep(200) }
    const token = JSON.parse(fs.readFileSync(path.join(root, 'server.json'), 'utf8')).token as string
    const B = async (m: string, p: string, body?: unknown) => { const r = await fetch(url + p, { method: m, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: (await r.json().catch(() => null)) as any } }

    const { makeCtx, FakeClaude } = await import('../../testutil.js')
    const { linkMachine } = await import('./autolink.js')
    const { confirmLink } = await import('./automove.js')
    const { addRepo } = await import('./repos.js')
    const { config } = await import('./store.js')
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const cap = { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }
      ctx.bridge.hello('m-beta', { label: 'beta-box', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: cap, platform: 'linux' } as never, false)
      ctx.bridge.hello('m-mac', { label: 'a-mac', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: cap, platform: 'darwin' } as never, false)
      ctx.bridge.request = (async (f: any, o: any) => {
        if (f.type === 'link_offer') { const code = (await B('POST', '/api/devices/pair/start', { url, grant: 'owner', scope: 'code' })).body.code as string; return { type: 'link', requestId: 'r', port, addrs: ['127.0.0.1'], code } }
        assert.equal(f.type, 'exec') // the daemon runs it on its own disk (the same disk here)
        let out = ''; let code = 0
        try { out = execFileSync('sh', ['-c', f.command], { encoding: 'utf8' }) } catch (e: any) { code = e.status ?? 1 }
        o.onFrame?.({ type: 'client', requestId: f.requestId, stream: 'stdout', chunk: out })
        return { type: 'control', requestId: f.requestId, event: 'exit', exitCode: code }
      }) as never

      confirmLink(ctx, 'm-beta')
      const peer = await linkMachine(ctx, 'm-beta', 'test')
      assert.ok(peer, 'alpha linked to beta through the daemon offer')
      const onBeta = (await addRepo(ctx, work, undefined, 'm-beta')).repo // the old "daemon row" path
      const onMac = { ...onBeta, id: 'macrepo', label: 'macrepo', machineId: 'm-mac' }
      const { saveConfig } = await import('./store.js'); const cfg = config(ctx)
      saveConfig(ctx, { ...cfg, repos: [...cfg.repos, onMac] })

      const app = new Hono()
      app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400))
      app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: 'owner' }); await next() })
      ownerStartRoutes(app, ctx)
      const post = (body: unknown) => app.request('/api/claude-code/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

      const ok = await post({ repoId: onBeta.id, machineId: 'm-beta', workspace: 'current', engine: 'claude-code', prompt: 'hello' })
      const j = (await ok.json()) as { id?: string; error?: string }
      assert.equal(ok.status, 200, JSON.stringify(j))
      const s = (await B('GET', `/api/claude-code/sessions/${j.id}`)).body
      assert.equal(s.id, j.id, 'the session lives on beta')
      assert.equal(fs.realpathSync(s.cwd), fs.realpathSync(work), 'in the folder picked on beta')

      const bad = await post({ repoId: 'macrepo', machineId: 'm-beta', engine: 'claude-code', prompt: 'x' })
      assert.equal(bad.status, 400)
      assert.match(((await bad.json()) as { error: string }).error, /folder on a-mac, not on /)

      const browsed = await post({ path: work, machineId: 'm-beta', workspace: 'current', engine: 'claude-code', prompt: 'again' })
      assert.equal(browsed.status, 200)
      await until(async () => (await B('GET', '/api/claude-code/sessions')).body.length >= 2)
    } finally { cleanup() }
  })
})
