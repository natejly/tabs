import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

// Two throwaway servers: A owns the Bot (policy, budget, approvals); B is a linked computer that hosts its folder and processes.
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const kids = new Map<string, ChildProcess>()
const free = (): Promise<number> => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)) }) })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
interface Srv { port: number; root: string; url: string; token: string }
async function boot(name: string, s: { port: number; root: string }, extra: Record<string, string> = {}): Promise<Srv> {
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], { cwd: serverDir, stdio: 'ignore', env: { ...process.env, PORT: String(s.port), BOATHOUSE_DATA_ROOT: s.root, HOME: s.root, BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_INSTANCE_NAME: name, ...extra } })
  kids.set(name, child)
  const url = `http://127.0.0.1:${s.port}`
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${url}/health`)).ok) break } catch { /* not up yet */ } await sleep(200) }
  return { ...s, url, token: JSON.parse(fs.readFileSync(path.join(s.root, 'server.json'), 'utf8')).token as string }
}
const stop = async (name: string) => { const k = kids.get(name); if (!k) return; k.kill('SIGTERM'); await new Promise((r) => { k.once('exit', r); setTimeout(r, 4000) }); kids.delete(name) }
const api = async (s: Srv, method: string, p: string, body?: unknown) => {
  const r = await fetch(s.url + p, { method, headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: r.status, body: (await r.json().catch(() => null)) as any }
}
const until = async <T>(f: () => Promise<T | undefined | false>, ms = 30_000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await sleep(250) } }

describe('a Bot whose computer lives on a linked computer', { timeout: 240_000 }, () => {
  const roots = [fs.mkdtempSync(path.join(os.tmpdir(), 'bh-a-')), fs.mkdtempSync(path.join(os.tmpdir(), 'bh-b-'))]
  after(async () => { await stop('A'); await stop('B'); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }) })

  it('runs there, stays isolated there, stops there, and the host must agree first', async () => {
    const script = path.join(roots[0]!, 'script.json')
    fs.writeFileSync(script, JSON.stringify({
      one: { match: 'REMOTE HOST RUN', steps: [{ tool: 'ws_run', input: { command: 'echo hello-from-host > proof.txt && pwd' } }, { tool: 'ws_run', input: { command: 'sleep 300', background: true } }, { tool: 'computer_note', input: { text: 'ran on the host' } }], final: 'Done.' },
    }))
    const [pa, pb] = [await free(), await free()]
    const B = await boot('B', { port: pb, root: roots[1]! })
    // Exercise a symlinked data root even where the temporary directory has no alias.
    const origin = path.join(roots[0]!, 'data')
    const alias = path.join(roots[0]!, 'alias')
    fs.mkdirSync(origin)
    fs.symlinkSync(origin, alias, 'junction')
    const A = await boot('A', { port: pa, root: alias }, { BOATHOUSE_FAKE_SCRIPT: script })

    const code = (await api(B, 'POST', '/api/devices/pair/start', { url: B.url, grant: 'owner', scope: 'code' })).body.code as string
    assert.equal((await api(A, 'POST', '/api/claude-code/peers', { code, url: B.url, name: 'Linux box' })).status, 200)
    const hosts = await until(async () => { const h = (await api(A, 'GET', '/api/botcomputer/hosts')).body; return h.hosts.find((x: any) => x.label === 'Linux box' && x.canHost) ? h : undefined })
    const peer = hosts.hosts.find((x: any) => x.label === 'Linux box')

    const bot = (await api(A, 'POST', '/api/agents', { name: 'Rowan', kind: 'bot', model: 'openai:gpt-5.4-mini', plugins: ['botcomputer'] })).body
    assert.equal((await api(A, 'PUT', `/api/botcomputer/${bot.id}/settings`, { autonomy: 'workspace', hostId: peer.id })).status, 200)
    const r = (await api(A, 'POST', '/api/routines', { agentId: bot.id, name: 'Remote', prompt: 'REMOTE HOST RUN', trigger: { kind: 'cron', cron: '0 3 * * *' } })).body

    // 1. B has not agreed to host: nothing runs there, and the Bot is told why.
    await api(A, 'POST', `/api/routines/${r.id}/run`)
    await until(async () => (await api(A, 'GET', `/api/routines/${r.id}/runs`)).body.find((x: any) => x.endedAt))
    assert.ok(!fs.existsSync(path.join(roots[1]!, 'bots')), 'B created nothing before its owner allowed it')

    // 2. B's owner allows it. A link's own token cannot do that.
    assert.equal((await api(B, 'PUT', '/api/botcomputer/host-accept', { on: true, unsandboxed: true })).status, 200)
    await api(A, 'POST', `/api/routines/${r.id}/run`)
    const hostHome = path.join(roots[1]!, 'bots', `remote-${bot.id}`, 'home')
    await until(async () => fs.existsSync(path.join(hostHome, 'proof.txt')))
    assert.equal(fs.readFileSync(path.join(hostHome, 'proof.txt'), 'utf8').trim(), 'hello-from-host')
    assert.ok(!fs.existsSync(path.join(origin, 'bots', bot.id, 'home', 'proof.txt')), 'nothing ran on the computer that owns the Bot')

    // 3. A shows the host's folder and the process; Stop all on A stops it on B.
    const info = await until(async () => { const i = (await api(A, 'GET', `/api/botcomputer/${bot.id}`)).body; return i.status.processes.some((p: any) => p.bg) ? i : undefined })
    assert.equal(info.status.host.name, 'Linux box')
    assert.equal(info.status.home, hostHome)
    const bg = info.status.processes.find((p: any) => p.bg)
    const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
    assert.ok(alive(bg.pid), 'the process is running on B')
    assert.equal((await api(A, 'POST', `/api/botcomputer/${bot.id}/stop-all`)).status, 200)
    await until(async () => !alive(bg.pid))
    // 4. Wipe on A wipes the host's folder.
    assert.equal((await api(A, 'POST', `/api/botcomputer/${bot.id}/wipe`, { confirm: 'wipe' })).status, 200)
    assert.ok(!fs.existsSync(path.join(hostHome, 'proof.txt')))
  })
})
