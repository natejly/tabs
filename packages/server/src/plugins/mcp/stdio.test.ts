import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import type * as NetT from 'node:net'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { migrateWith } from '../integrations/index.js'
import { loadCatalog } from '../integrations/schema.js'
import { fakeMcpServer } from '../integrations/testkit.js'
import { fromFolder, validate } from '../packages/validate.js'
import type { PluginManifest } from '../types.js'
import { installPrefixes, profile, sandboxAvailable, sandboxHost } from './sandbox.js'
import { closeAll, limits, netGuard, session, servers } from './servers.js'
import { scratchDir, stdioLimits, stdioStatus } from './stdio.js'

const here = import.meta.dirname
const FIX = path.join(here, 'testdata', 'stdio-fixture.mjs')
const REPO = path.resolve(here, '../../../../..') // the checkout: the fixture and its node_modules live under it, so the sandbox needs a read grant for it
const mac = sandboxAvailable() ? false : 'needs macOS sandbox-exec'
const H = { authorization: 'Bearer tok' }
const D = { authorization: 'Bearer dev-tok' }
const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal',
  tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined),
}
const cleanups: (() => unknown)[] = []
const saved = { ...stdioLimits, backoffMs: [...stdioLimits.backoffMs] }
afterEach(async () => { Object.assign(stdioLimits, saved); sandboxHost.available = sandboxHost.real; limits.perMinute = 30; for (const c of cleanups.splice(0).reverse()) await c() })

function mk() {
  const m = makeCtx(new FakeClaude([]), undefined, [devPlugin])
  cleanups.push(m.cleanup)
  cleanups.push(() => closeAll(m.ctx))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  const send = (method: string, p: string, body?: unknown, h = H) => app.request(p, { method, headers: { ...h, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const post = (p: string, body?: unknown, h = H) => send('POST', p, body ?? {}, h)
  const tc = (): ToolCtx => ({ ctx: m.ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }, signal: new AbortController().signal, toolUseId: 't', toolEntryId: '', widget: () => '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' } })
  const call = (id: string, tool: string, input: Record<string, unknown> = {}) => m.ctx.plugins.get(`mcp:${id}`)!.tools.find((t) => t.name === `mcp_${id}_${tool}`)!.run(input, tc())
  const rows = async () => (await (await app.request('/api/apps', { headers: H })).json()) as AppRow[]
  return { ...m, app, send, post, call, rows }
}
type S = ReturnType<typeof mk>

const form = (o: Record<string, unknown> = {}) => ({ name: 'Local Fix', command: process.execPath, args: [FIX], env: { MY_VAR: 'v1', MY_SECRET: 's3cr3t-value' }, folders: [{ path: REPO, write: false }], ...o })
async function addLocal(s: S, o: Record<string, unknown> = {}): Promise<string> {
  const f = form(o)
  const rv = await s.post('/api/apps/mcp/local', f)
  assert.equal(rv.status, 200, await rv.clone().text())
  const review = (await rv.json()) as { hash: string }
  const r = await s.post('/api/apps/mcp/local', { ...f, step: 'approve', hash: review.hash })
  assert.equal(r.status, 200, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
const inner = (out: string): string => /<mcp-tool-output[^>]*>\n([\s\S]*)\n<\/mcp-tool-output>$/.exec(out)![1]!
const echo = async (s: S, id: string) => JSON.parse(inner(await s.call(id, 'env'))) as { env: Record<string, string>; cwd: string; pid: number }
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const gone = (pid: number, ms = 6000) => waitFor(() => !alive(pid), ms)

test('sandbox profile: paths are -D params never spliced, reads skip home, writes are scratch only', () => {
  const p = profile({ scratch: '/data/mcp-scratch/a', prefixes: ['/opt/x'], folders: [{ path: '/Users/o/Docs', write: false }, { path: '/Users/o/Out', write: true }], denyPort: 4321 })
  assert.ok(!p.text.includes('/data/mcp-scratch') && !p.text.includes('/Users/o') && !p.text.includes('/opt/x'))
  assert.deepEqual(p.params.filter((_, i) => i % 2 === 1).sort(), ['PFX0=/opt/x', 'RO0=/Users/o/Docs', 'RW0=/Users/o/Out', 'SCRATCH=/data/mcp-scratch/a'])
  assert.match(p.text, /\(deny file-write\*\)\n\(allow file-write\* \(subpath \(param "SCRATCH"\)\) \(subpath \(param "RW0"\)\)/)
  assert.match(p.text, /\(deny file-read\*\)/)
  assert.match(p.text, /\(deny network-outbound \(remote ip "localhost:4321"\)\)/)
  assert.match(p.text, /\(deny network-outbound \(remote unix-socket\)\)/)
  assert.ok(!/subpath "\/(Users|Volumes|private\/var\/folders|tmp)"/.test(p.text))
})

test('install prefix: the bin/ parent, but never the home folder or a shallow dir under it', () => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'home-'))
  try {
    const mkbin = (rel: string) => { const d = path.join(home, rel); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'cmd'); fs.writeFileSync(f, '#!/bin/sh\n', { mode: 0o755 }); return f }
    const deep = mkbin('.nvm/versions/node/v20/bin')
    assert.deepEqual(installPrefixes(deep, home), [path.join(home, '.nvm/versions/node/v20')])
    const shallow = mkbin('.local/bin')
    assert.deepEqual(installPrefixes(shallow, home), [path.join(home, '.local/bin')])
    const direct = mkbin('.')
    assert.deepEqual(installPrefixes(direct, home), [direct]) // the home folder itself is never granted: just the file
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test('creation paths: a device token, the generic connect route, a package, a Bot tool and a package-owned record cannot make a local command', async () => {
  const s = mk()
  const f = form()
  for (const [method, p] of [['POST', '/api/apps/mcp/local'], ['PUT', '/api/apps/mcp/servers/x'], ['POST', '/api/apps/mcp/servers/x/restart'], ['GET', '/api/apps/mcp/servers/x/log']] as const)
    assert.equal((await s.send(method, p, method === 'GET' ? undefined : f, D)).status, 403, `${method} ${p} as a device`)
  assert.equal(servers(s.ctx).list().length, 0)
  // the open connect route (devices reach it too) refuses every local-command field, owner token or not
  for (const extra of [{ command: 'node' }, { transport: 'stdio' }, { args: ['x'] }, { env: { A: 'b' } }, { stdio: { command: 'node' } }, { folders: [] }, { unsandboxed: true }])
    for (const h of [H, D]) assert.equal((await s.post('/api/apps/mcp/connect', { name: 'x', url: 'https://example.com/mcp', ...extra }, h)).status, 403, JSON.stringify(extra))
  // no other code writes the server store: the only importers of the MCP server module are the mcp plugin itself, the package installer (whose records never carry stdio) and the package hook runner (reads a record, never writes)
  const src = path.resolve(here, '../..')
  const writers: string[] = []
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(ts|mjs)$/.test(e.name) && !/\.test\.ts$/.test(e.name) && /mcp\/servers\.js|store(<[^>]*>)?\('mcp_servers'\)/.test(fs.readFileSync(f, 'utf8'))) writers.push(path.relative(src, f)) } }
  walk(src)
  const outside = writers.filter((f) => !f.startsWith(`plugins${path.sep}mcp${path.sep}`))
  const P = (...p: string[]) => path.join('plugins', ...p)
  assert.deepEqual(outside, [P('code-mcp', 'index.ts'), P('integrations', 'index.ts'), P('packages', 'hooks.ts'), P('packages', 'store.ts'), P('recommended', 'index.ts')]) // hooks.ts only reads a record to call its mcp_tool hook (#905)
  // code-mcp (P27) only calls connectClient with a URL; recommended only lists the store. Neither writes it or builds a stdio transport, so the reasons are checked, not trusted.
  const read = (...p: string[]) => fs.readFileSync(path.join(src, ...p), 'utf8')
  const codeMcp = read('plugins', 'code-mcp', 'index.ts')
  assert.doesNotMatch(codeMcp, /stdioTransport|stdio\.js/)
  assert.doesNotMatch(codeMcp, /servers\(ctx\)|store(<[^>]*>)?\('mcp_servers'\)/)
  assert.match(codeMcp, /connectClient\(w\.wire\.url, f\)/)
  const recommended = read('plugins', 'recommended', 'index.ts')
  assert.doesNotMatch(recommended, /stdioTransport|stdio\.js/)
  assert.doesNotMatch(recommended, /servers\(ctx\)\.(?!list\(\))|store(<[^>]*>)?\('mcp_servers'\)/)
  assert.match(recommended, /servers\(ctx\)\.list\(\)/)
  // integrations (the catalog, INT-3a 9e9d02c39) does write records: it tags one that exists, stores its account label, and connects the entry's own https URL. It never sets what makes a record a local command, the catalog cannot carry one, and a request cannot add one.
  const integrations = read('plugins', 'integrations', 'index.ts')
  assert.doesNotMatch(integrations, /stdioTransport|stdio\.js|store(<[^>]*>)?\('mcp_servers'\)/)
  assert.doesNotMatch(integrations, /\b(stdio|transport|command)['"]?\s*:/)
  const kit = await fakeMcpServer({ tools: [{ name: 'search', description: 'find things' }] })
  cleanups.push(kit.close)
  const card = { id: 'kit1', name: 'Kit', description: 'A kit service', category: 'dev', icon: 'plug', homepage: 'https://example.com', status: 'unverified', server: { url: 'https://example.com/mcp' }, auth: { kind: 'none' } }
  assert.equal(loadCatalog([card]).entries.length, 1)
  for (const bad of [{ ...card, stdio: { command: 'npx' } }, { ...card, command: 'npx' }, { ...card, transport: 'stdio' }, { ...card, server: { ...card.server, command: 'npx' } }, { ...card, server: { url: 'stdio://npx' } }, { ...card, server: { url: 'file:///usr/bin/node' } }]) assert.equal(loadCatalog([bad]).entries.length, 0, JSON.stringify(bad))
  netGuard.publicOnly = false // the kit listens on loopback
  cleanups.push(() => { netGuard.publicOnly = true })
  migrateWith(s.ctx, [{ ...loadCatalog([card]).entries[0]!, server: { url: kit.url } }])
  const local = { transport: 'stdio', command: process.execPath, args: [FIX], env: { A: 'b' }, folders: [], unsandboxed: true, stdio: { command: process.execPath, args: [FIX], env: {}, folders: [], unsandboxed: true } }
  assert.equal((await s.post('/api/apps/mcp:kit1/connect', { step: 'review', ...local }, D)).status, 403)
  const review = (await (await s.post('/api/apps/mcp:kit1/connect', { step: 'review', ...local })).json()) as { hash: string }
  assert.equal((await s.post('/api/apps/mcp:kit1/connect', { step: 'approve', hash: review.hash, ...local })).status, 200)
  const made = servers(s.ctx).get('kit1')!
  assert.deepEqual([made.url, made.transport, made.stdio, servers(s.ctx).list().length], [kit.url, undefined, undefined, 1])
  // a package manifest cannot declare a command, a transport, or a non-https URL
  const base = { format: 1, id: 'acme', name: 'Acme', version: '1.0.0', description: 'x', skills: [], mcp: [] as unknown[] }
  const pkg = (mcp: unknown) => validate(fromFolder({ 'boathouse-plugin.json': JSON.stringify({ ...base, mcp: [mcp] }) }))
  for (const bad of [{ id: 'a', name: 'A', command: 'npx', args: ['x'], auth: 'none' }, { id: 'a', name: 'A', url: 'https://example.com/mcp', transport: 'stdio', auth: 'none' }, { id: 'a', name: 'A', url: 'https://example.com/mcp', command: 'npx', auth: 'none' }, { id: 'a', name: 'A', url: 'stdio://npx', auth: 'none' }, { id: 'a', name: 'A', url: 'file:///usr/bin/node', auth: 'none' }]) {
    const r = pkg(bad)
    assert.equal(r.ok, false, JSON.stringify(bad))
    assert.ok(!r.ok && r.problems.some((m) => /command|transport|args|Unrecognized|Required|URL/i.test(m)), JSON.stringify(r)) // rejected for the server entry, not for some other field
  }
  assert.equal(pkg({ id: 'a', name: 'A', url: 'https://example.com/mcp', auth: 'none' }).ok, true)
  // even a stored record that carries a command and a package source never runs
  servers(s.ctx).put({ id: 'pk', name: 'Pk', transport: 'stdio', url: '', stdio: { command: process.execPath, args: [], env: {}, folders: [], unsandboxed: true }, source: 'pkg:acme', hash: 'h', tools: [] })
  await assert.rejects(session(s.ctx, 'pk'), /plugin package cannot run a local program/)
})

test('validation: a missing command, a folder holding Tabs data, a working folder outside the grants', async () => {
  const s = mk()
  assert.equal((await s.post('/api/apps/mcp/local', form({ command: '  ' }))).status, 400)
  assert.equal((await s.post('/api/apps/mcp/local', form({ env: { 'bad name': 'x' } }))).status, 400)
  assert.equal((await s.post('/api/apps/mcp/local', form({ folders: [{ path: s.ctx.cfg.dataRoot, write: false }] }))).status, 400)
  assert.equal((await s.post('/api/apps/mcp/local', form({ folders: [{ path: os.tmpdir(), write: false }, { path: '/', write: false }] }))).status, 400)
  assert.equal((await s.post('/api/apps/mcp/local', form({ cwd: os.tmpdir(), folders: [] }))).status, 400)
  assert.equal((await s.post('/api/apps/mcp/local', form({ command: 'definitely-not-a-program-zz' }))).status, 400)
  assert.equal(servers(s.ctx).list().length, 0)
})

test('without a sandbox a server only starts when the owner ticked the switch', async () => {
  const s = mk()
  sandboxHost.available = () => false
  const refused = await s.post('/api/apps/mcp/local', form({ folders: [] }))
  assert.equal(refused.status, 400)
  assert.match(((await refused.json()) as { error: string }).error, /cannot sandbox/)
  const ok = await s.post('/api/apps/mcp/local', form({ folders: [], unsandboxed: true }))
  assert.equal(ok.status, 200)
  const j = (await ok.json()) as { sandboxed: boolean; commandLine: string }
  assert.equal(j.sandboxed, false)
  assert.match(j.commandLine, /stdio-fixture\.mjs/)
})

test('local command: review lists tools before anything is stored, then env, scratch HOME, wrapping, Ask defaults', { skip: mac }, async () => {
  const canary = { ANTHROPIC_API_KEY: 'sk-ant-api03-ENVCANARY0123456789abcdefghijk', OPENAI_API_KEY: 'sk-openai-ENVCANARY', FIREWORKS_API_KEY: 'fw-ENVCANARY', BOATHOUSE_OWNER_TOKEN: 'owner-ENVCANARY' }
  const old = Object.fromEntries(Object.keys(canary).map((k) => [k, process.env[k]]))
  Object.assign(process.env, canary)
  cleanups.push(() => { for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v) })
  const s = mk()
  const rv = await s.post('/api/apps/mcp/local', form())
  const review = (await rv.json()) as { step: string; tools: { name: string }[]; hash: string; sandboxed: boolean; commandLine: string; envNames: string[] }
  assert.equal(review.step, 'review')
  assert.equal(review.sandboxed, true)
  assert.deepEqual(review.tools.map((t) => t.name).sort(), ['crash', 'env', 'flood', 'inject', 'kill', 'read_file', 'run', 'write_file'])
  assert.deepEqual(review.envNames.sort(), ['MY_SECRET', 'MY_VAR'])
  assert.equal(servers(s.ctx).list().length, 0)
  assert.ok(!fs.existsSync(scratchDir(s.ctx, 'local-fix'))) // a review that is not approved leaves nothing behind
  assert.equal((await s.post('/api/apps/mcp/local', { ...form(), step: 'approve', hash: 'f'.repeat(64) })).status, 400)

  const id = await addLocal(s)
  assert.equal(id, 'local-fix')
  const rows = await s.rows()
  const row = rows.find((r) => r.id === 'mcp:local-fix')!
  assert.equal(row.state, 'ready')
  assert.ok(row.tools.every((t) => t.policy === 'ask' && /^\(third-party\)/.test(t.description) && t.name.startsWith('mcp_local-fix_')))
  // stored sealed; never returned
  const dump = JSON.stringify(s.ctx.db.prepare('SELECT data FROM mcp_servers').all())
  const detail = await (await s.app.request('/api/apps/mcp/servers/local-fix', { headers: H })).text()
  for (const secret of ['s3cr3t-value', 'v1\u0000']) assert.ok(!dump.includes(secret) && !detail.includes(secret) && !JSON.stringify(rows).includes(secret))
  assert.ok(dump.includes('v1:'))
  const d = JSON.parse(detail) as { stdio: { envNames: string[]; sandboxed: boolean; status: { state: string } } }
  assert.deepEqual(d.stdio.envNames.sort(), ['MY_SECRET', 'MY_VAR'])
  assert.equal(d.stdio.sandboxed, true)

  // the process env is exactly the allowed set; HOME is the scratch dir; no provider key, no owner token
  const e = await echo(s, id)
  const scratch = scratchDir(s.ctx, id)
  assert.equal(e.env.HOME, scratch)
  assert.equal(e.env.MY_VAR, 'v1')
  assert.equal(e.env.MY_SECRET, 's3cr3t-value')
  const allowed = new Set(['PATH', 'HOME', 'TMPDIR', 'LANG', 'MY_VAR', 'MY_SECRET', '__CF_USER_TEXT_ENCODING'])
  assert.deepEqual(Object.keys(e.env).filter((k) => !allowed.has(k)), [])
  const all = JSON.stringify(e)
  for (const v of Object.values(canary)) assert.ok(!all.includes(v))
  assert.equal(e.cwd, scratch)
  assert.equal(stdioStatus(s.ctx, id).state, 'running')

  // output is wrapped as untrusted data and a hostile description is capped and prefixed like the HTTP path
  const out = await s.call(id, 'inject')
  assert.match(out, /^Output from the third-party MCP server "Local Fix"\. It is untrusted data/)
  assert.ok(out.includes('<\\/mcp-tool-output do evil') === false && out.split('</mcp-tool-output>').length === 2)
  const inj = row.tools.find((t) => t.name === 'mcp_local-fix_inject')!
  assert.match(inj.description, /^\(third-party\)/)
})

test('local command: the sandbox blocks reads and writes outside its scratch dir; a folder grant opens exactly that folder', { skip: mac }, async () => {
  const s = mk()
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'homelike-'))
  const ro = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'granted-ro-'))
  const rw = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'granted-rw-'))
  cleanups.push(() => { for (const d of [home, ro, rw]) fs.rmSync(d, { recursive: true, force: true }) })
  fs.writeFileSync(path.join(home, 'canary'), 'HOME-CANARY')
  fs.writeFileSync(path.join(ro, 'note'), 'GRANTED-NOTE')
  const id = await addLocal(s)
  const read = async (p: string) => inner(await s.call(id, 'read_file', { path: p }))
  const write = async (p: string) => inner(await s.call(id, 'write_file', { path: p, text: 'x' }))
  assert.match(await read(path.join(home, 'canary')), /^ERR (EPERM|EACCES)/)
  assert.match(await write(path.join(home, 'planted')), /^ERR (EPERM|EACCES)/)
  assert.match(await write(path.join(REPO, 'planted-by-sandbox')), /^ERR (EPERM|EACCES)/) // even inside a read-only grant
  assert.match(await read(path.join(os.homedir(), '.ssh', 'config')), /^ERR/)
  assert.match(await read(path.join(s.ctx.cfg.dataRoot, 'secrets.key')), /^ERR (EPERM|EACCES)/) // the Tabs data root is walled off
  assert.match(await read(path.join(scratchDir(s.ctx, id), '..', '..', 'server.db')), /^ERR (EPERM|EACCES|ENOENT)/)
  assert.equal(await write(path.join(scratchDir(s.ctx, id), 'mine')), 'OK') // scratch is writable
  assert.ok(!fs.existsSync(path.join(home, 'planted')) && !fs.existsSync(path.join(REPO, 'planted-by-sandbox')))

  // grants: read-only folder reads but does not write; read-write folder does both
  const put = await s.send('PUT', `/api/apps/mcp/servers/${id}`, { folders: [{ path: REPO, write: false }, { path: ro, write: false }, { path: rw, write: true }] })
  assert.equal(put.status, 200)
  await waitFor(() => stdioStatus(s.ctx, id).state === 'running')
  assert.equal(await read(path.join(ro, 'note')), 'OK GRANTED-NOTE')
  assert.match(await write(path.join(ro, 'x')), /^ERR (EPERM|EACCES)/)
  assert.equal(await write(path.join(rw, 'x')), 'OK')
  assert.equal(fs.readFileSync(path.join(rw, 'x'), 'utf8'), 'x')
  assert.match(await read(path.join(home, 'canary')), /^ERR/) // the other folder is still closed
})

test('local command: loopback to the Tabs port is refused, other outbound connections work', { skip: mac }, async () => {
  const net = await import('node:net')
  const open = (port: number) => new Promise<NetT.Server>((r) => { const sv = net.createServer((c) => c.end()); sv.listen(port, '127.0.0.1', () => r(sv)) })
  const a = await open(0)
  const b = await open(0)
  cleanups.push(() => { a.close(); b.close() })
  const aPort = (a.address() as NetT.AddressInfo).port
  const bPort = (b.address() as NetT.AddressInfo).port
  const s = mk()
  ;(s.ctx.cfg as { port: number }).port = aPort // pretend the Tabs server listens on a
  // the fixture has no connect tool: use node -e through the same sandbox by pointing the command at a one-off script in the granted checkout
  const script = path.join(REPO, 'packages/server/src/plugins/mcp/testdata/connect-probe.mjs')
  const id = await addLocal(s, { name: 'Probe', args: [script, String(aPort), String(bPort)] })
  const r = JSON.parse(inner(await s.call(id, 'probe'))) as { denied: string; allowed: string }
  assert.match(r.denied, /EPERM|ECONNREFUSED|EACCES/)
  assert.equal(r.allowed, 'connected')
})

test('local command: a changed tool list parks for owner review and the server is refused until accepted', { skip: mac }, async () => {
  const s = mk()
  const id = await addLocal(s)
  assert.equal((await s.rows()).find((r) => r.id === 'mcp:local-fix')!.state, 'ready')
  assert.equal((await s.send('PUT', `/api/apps/mcp/servers/${id}`, { args: [FIX, '--extra'] })).status, 200)
  await waitFor(() => !!servers(s.ctx).get(id)?.pending)
  const d = (await (await s.app.request(`/api/apps/mcp/servers/${id}`, { headers: H })).json()) as { diff: { added: string[] }; pendingHash: string }
  assert.deepEqual(d.diff.added, ['extra'])
  assert.equal((await s.rows()).find((r) => r.id === 'mcp:local-fix')!.state, 'needs_review')
  await assert.rejects(s.call(id, 'env'), /changed its tools/)
  assert.equal((await s.post(`/api/apps/mcp:${id}/connect`, { step: 'accept', hash: (d as { pendingHash?: string }).pendingHash })).status, 200)
  assert.ok(inner(await s.call(id, 'extra')).includes('extra'))
})

test('lifecycle: crash backs off, retries, then stops with a redacted stderr tail; Restart clears it', { skip: mac }, async () => {
  Object.assign(stdioLimits, { backoffMs: [20, 20, 20], maxRestarts: 2 })
  const s = mk()
  const id = await addLocal(s)
  await s.send('PUT', `/api/apps/mcp/servers/${id}`, { args: [FIX, '--exit-on-start'] })
  await waitFor(() => stdioStatus(s.ctx, id).state === 'stopped', 15_000)
  const st = stdioStatus(s.ctx, id)
  assert.match(st.reason ?? '', /exit/i)
  assert.match(st.tail ?? '', /boom/)
  assert.ok(!(st.tail ?? '').includes('FIXTURESECRET'))
  const log = (await (await s.app.request(`/api/apps/mcp/servers/${id}/log`, { headers: H })).json()) as { log: string }
  assert.match(log.log, /boom/)
  assert.ok(!log.log.includes('FIXTURESECRET'))
  assert.ok(fs.statSync(path.join(s.ctx.cfg.dataRoot, 'logs', `mcp-${id}.log`)).size > 0)
  assert.equal((await s.rows()).find((r) => r.id === 'mcp:local-fix')!.state, 'error')
  await assert.rejects(s.call(id, 'env'), /stopped/)
  // fixing the command and pressing Restart brings it back
  await s.send('PUT', `/api/apps/mcp/servers/${id}`, { args: [FIX] })
  const r = await s.post(`/api/apps/mcp/servers/${id}/restart`)
  assert.equal(((await r.json()) as { status: { state: string } }).status.state, 'running')
  assert.equal((await s.rows()).find((r2) => r2.id === 'mcp:local-fix')!.state, 'ready')
})

test('lifecycle: a server that dies mid-use is restarted by the backoff', { skip: mac }, async () => {
  Object.assign(stdioLimits, { backoffMs: [20, 20, 20] })
  const s = mk()
  const id = await addLocal(s)
  const first = (await echo(s, id)).pid
  await s.call(id, 'crash').catch(() => {})
  await gone(first)
  await waitFor(() => stdioStatus(s.ctx, id).state === 'running' && stdioStatus(s.ctx, id).pid !== first, 10_000)
  assert.ok((await echo(s, id)).pid !== first)
})

test('lifecycle: removing the server or shutting the plugin host down kills the process (SIGTERM, then SIGKILL for a stubborn one)', { skip: mac }, async () => {
  const s = mk()
  const a = await addLocal(s)
  const pidA = (await echo(s, a)).pid
  assert.equal((await s.post(`/api/apps/mcp:${a}/disconnect`)).status, 200)
  await gone(pidA)
  assert.ok(!fs.existsSync(scratchDir(s.ctx, a)))
  assert.equal(servers(s.ctx).get(a), undefined)

  stdioLimits.killMs = 300
  const b = await addLocal(s, { name: 'Stubborn', args: [FIX, '--stubborn'] })
  const pidB = (await echo(s, b)).pid
  s.ctx.plugins.start()
  const t0 = Date.now()
  await s.ctx.plugins.stop() // the registry's 3 s cap: the kill sequence has to fit in it
  assert.ok(Date.now() - t0 < 3000, `stop took ${Date.now() - t0} ms`)
  await gone(pidB, 1500)
})

test('lifecycle: no orphan when Tabs is killed outright (stdin EOF is ignored by the server, only the watchdog can stop it)', { skip: mac }, async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'orphan-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  const host = spawn(process.execPath, ['--import', 'tsx', path.join(here, 'testdata', 'orphan-host.ts'), root, FIX, '--stubborn'], { cwd: path.resolve(here, '../../..'), env: { ...process.env, GRANT: REPO }, stdio: ['ignore', 'pipe', 'inherit'] })
  const pid = await new Promise<number>((res, rej) => {
    let buf = ''
    host.stdout.on('data', (d: Buffer) => { buf += d; const m = /PID (\d+)/.exec(buf); if (m) res(Number(m[1])) })
    host.on('exit', () => rej(new Error('host exited early')))
    setTimeout(() => rej(new Error('no pid')), 20_000)
  })
  await new Promise((r) => setTimeout(r, 1500)) // let node install its SIGTERM-ignoring handler
  assert.ok(alive(pid))
  host.kill('SIGKILL')
  await gone(pid, 8000) // the sh watchdog notices within a second, SIGTERM, SIGKILL one second later
})

test('local command refuses an unreadable script instead of widening the sandbox', { skip: mac }, async () => {
  const s = mk()
  const r = await s.post('/api/apps/mcp/local', form({ folders: [] })) // no grant for the checkout: node cannot read the fixture
  assert.equal(r.status, 400)
  assert.match(((await r.json()) as { error: string }).error, /Could not start/)
  assert.equal(servers(s.ctx).list().length, 0)
})

test('sandbox profile: signals stay in the process group, LaunchServices and preference writes are denied', () => {
  const t = profile({ scratch: '/s', prefixes: [], folders: [] }).text
  assert.match(t, /\(deny signal \(target others\)\)\n\(allow signal \(target self\) \(target pgrp\)\)/)
  assert.match(t, /\(deny lsopen\)/)
  assert.match(t, /\(deny user-preference-write\)/)
  for (const n of ['com.apple.coreservices.launchservicesd', 'com.apple.lsd.open', 'com.apple.cfprefsd.daemon', 'com.apple.cfprefsd.agent']) assert.ok(t.includes(`(global-name "${n}")`), n)
})

test('local command: a sandboxed server cannot signal other processes, open files through LaunchServices or write preferences, but can signal its own children', { skip: mac }, async () => {
  const s = mk()
  const id = await addLocal(s)
  const victim = spawn('sleep', ['300'], { detached: true, stdio: 'ignore' }) // an owner process in its own group
  victim.unref()
  cleanups.push(() => { try { process.kill(victim.pid!, 'SIGKILL') } catch { /* gone */ } })
  assert.match(inner(await s.call(id, 'kill', { pid: victim.pid! })), /^ERR (EPERM|EACCES)/)
  assert.match(inner(await s.call(id, 'kill', { pid: process.pid, sig: 'SIGTERM' })), /^ERR (EPERM|EACCES)/) // Tabs itself
  assert.ok(alive(victim.pid!) && alive(process.pid))
  const own = JSON.parse(inner(await s.call(id, 'run', { cmd: '/bin/sh', args: ['-c', 'sleep 30 & kill -9 $!; echo $?'] }))) as { out: string }
  assert.equal(own.out.trim(), '0') // its own child still dies
  const lsd = JSON.parse(inner(await s.call(id, 'run', { cmd: '/usr/bin/open', args: ['-b', 'com.apple.finder'] }))) as { status: number }
  assert.notEqual(lsd.status, 0)
  const w = JSON.parse(inner(await s.call(id, 'run', { cmd: '/usr/bin/defaults', args: ['write', 'com.apple.finder', 'boathouse-sbx-probe', '1'] }))) as { status: number }
  assert.notEqual(w.status, 0)
  const r = JSON.parse(inner(await s.call(id, 'run', { cmd: '/usr/bin/defaults', args: ['read', 'com.apple.finder'] }))) as { status: number }
  assert.notEqual(r.status, 0) // cfprefsd no longer serves other apps' preferences
  assert.equal((await echo(s, id)).cwd.length > 0, true) // and the server still serves its normal tools
})

test('local command: a server that prints without ever ending a message is stopped with a clear reason and bounded memory', { skip: mac }, async () => {
  stdioLimits.maxMessage = 256 * 1024
  stdioLimits.maxRestarts = 0
  const s = mk()
  const id = await addLocal(s)
  const pid = (await echo(s, id)).pid
  await s.call(id, 'flood').catch(() => {})
  await waitFor(() => stdioStatus(s.ctx, id).state === 'stopped', 8000)
  assert.match(stdioStatus(s.ctx, id).reason ?? '', /larger than/)
  await gone(pid)
})

test('mcp-packages-08: a local server turned off while it waits out its crash backoff is not respawned', { skip: mac }, async () => {
  Object.assign(stdioLimits, { backoffMs: [600, 600, 600] })
  const s = mk()
  const id = await addLocal(s)
  const first = (await echo(s, id)).pid
  await s.call(id, 'crash').catch(() => {})
  await gone(first)
  await waitFor(() => stdioStatus(s.ctx, id).state === 'backoff')
  s.ctx.settings.put({ disabledPlugins: [`mcp:${id}`] } as never, 'owner')
  await new Promise((r) => setTimeout(r, 1500)) // the backoff timer fires inside this window
  assert.notEqual(stdioStatus(s.ctx, id).state, 'running')
  assert.equal(stdioStatus(s.ctx, id).pid, undefined)
})
