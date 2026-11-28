import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, test } from 'node:test'
import type { AppRow, StageResponse } from '@boathouse/protocol'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { kvSet } from './db.js'
import { goodFolder, makeZip, zipOf } from './fixtures/pkg/zip.js'
import { createApp } from './http.js'
import { deps, download } from './plugins/packages/net.js'
import { fromFolder, mcpUrlProblem, PkgError, unzip, validate } from './plugins/packages/validate.js'
import { FakeClaude, makeCtx } from './testutil.js'

const real = { ...deps }
afterEach(() => Object.assign(deps, real))
const H = { authorization: 'Bearer tok' }
const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const call = (method: string, p: string, body?: unknown, headers: Record<string, string> = H) =>
    app.request(p, { method, headers: { ...headers, ...(typeof body === 'string' ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  return { ...m, app, call, main: m.ctx.agents.ensureMain() }
}
type M = ReturnType<typeof mk>
const ID = 'pkg:acme-research'
const stageGood = async (t: M, files = goodFolder()) => (await (await t.call('POST', '/api/pkgs/stage', { files })).json()) as StageResponse
const withEdit = (patch: (m: Record<string, any>) => void, extra: Record<string, string> = {}) => {
  const g = goodFolder()
  const m = JSON.parse(g['boathouse-plugin.json']!)
  patch(m)
  return { ...g, ...extra, 'boathouse-plugin.json': JSON.stringify(m) }
}
const problems = (rec: Record<string, string>) => { const v = validate(fromFolder(rec)); return v.ok ? [] : v.problems }
const rejects = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e) => e instanceof PkgError && re.test(e.message))

test('mcp urls: trailing-dot localhost, IPv6, numeric and credentialed hosts are refused', () => {
  for (const u of ['https://localhost./x', 'https://foo.local./x', 'https://a.localhost/x', 'https://[::1]/x', 'https://2130706433/x', 'https://0x7f.1/x', 'https://127.0.0.1/x', 'https://u:p@x.example/x', 'http://x.example/x', 'x.example', 'ftp://x.example', 'javascript:alert(1)'])
    assert.ok(mcpUrlProblem(u), u)
  assert.equal(mcpUrlProblem('https://mcp.acme.example/mcp?x=1'), null)
})

test('download: every private flavour is refused, including mapped IPv6 and a mixed DNS answer', async () => {
  deps.fetch = (async () => { throw new Error('must not connect') }) as typeof fetch
  for (const ip of ['127.0.0.1', '0.0.0.0', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1']) {
    deps.resolve = async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }]
    await assert.rejects(download('https://x.example/a.zip', { max: 100 }), /private or local/, ip)
  }
  deps.resolve = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }]
  await assert.rejects(download('https://x.example/a.zip', { max: 100 }), /private or local/)
  deps.resolve = async () => []
  await assert.rejects(download('https://x.example/a.zip', { max: 100 }), /Could not find/)
  for (const lit of ['https://127.0.0.1/a', 'https://[::1]/a', 'https://169.254.169.254/latest']) await assert.rejects(download(lit, { max: 100 }), /private or local/, lit)
  await assert.rejects(download('not a url', { max: 100 }), /not a valid link/)
})

test('download: a fetch that throws or an HTTP error becomes a plain sentence', async () => {
  deps.resolve = async () => [{ address: '93.184.216.34', family: 4 }]
  deps.fetch = (async () => { throw new Error('boom') }) as typeof fetch
  await assert.rejects(download('https://x.example/a', { max: 100 }), /download failed: boom/)
  deps.fetch = (async () => new Response('no', { status: 404 })) as typeof fetch
  await assert.rejects(download('https://x.example/a', { max: 100 }), /error 404/)
})

test('zip: container oddities (empty, zip64 marker, encrypted, odd method, lying size, data past end)', () => {
  rejects(() => unzip(Buffer.alloc(0)), /not a readable/)
  const empty = makeZip([])
  assert.equal(unzip(empty).size, 0)
  assert.ok(!validate(unzip(empty)).ok)
  const z = zipOf(goodFolder())
  const eocd = z.length - 22
  const z64 = Buffer.from(z); z64.writeUInt16LE(0xffff, eocd + 10)
  rejects(() => unzip(z64), /Zip64/)
  const enc = makeZip([{ name: 'a.md', data: 'x' }])
  const cd = enc.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  const e1 = Buffer.from(enc); e1.writeUInt16LE(1, cd + 8)
  rejects(() => unzip(e1), /encrypted/)
  const e2 = Buffer.from(enc); e2.writeUInt16LE(9, cd + 10)
  rejects(() => unzip(e2), /unsupported compression/)
  const e3 = Buffer.from(enc); e3.writeUInt32LE(99, cd + 24) // header claims 99 bytes, entry is 1
  rejects(() => unzip(e3), /corrupt/)
  const e4 = Buffer.from(enc); e4.writeUInt32LE(0x7fffffff, cd + 20) // compressed size past the end
  rejects(() => unzip(e4), /not a readable/)
  const e5 = Buffer.from(enc); e5.writeUInt32LE(0x7fffffff, cd + 42) // local header offset past the end
  rejects(() => unzip(e5), /not a readable/)
})

test('zip: a stored (uncompressed) entry over the per-file cap, directory entries, and macOS litter', () => {
  rejects(() => unzip(makeZip([{ name: 'big.md', data: 'a'.repeat(1_000_001), store: true }])), /larger than 1 MB/)
  assert.equal(unzip(makeZip([{ name: 'dir/', data: '' }, { name: 'dir/a.md', data: 'x' }])).size, 1)
  rejects(() => unzip(makeZip([{ name: '__MACOSX/._a.md', data: 'x' }])), /hidden/)
  rejects(() => unzip(makeZip([{ name: 'a.md', data: 'x' }, { name: '.DS_Store', data: 'x' }])), /hidden/)
})

test('folder upload: counts, duplicates, sizes and bad paths', () => {
  rejects(() => fromFolder(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`f${i}.md`, 'x']))), /more than 200/)
  rejects(() => fromFolder({ 'A.md': 'x', 'a.md': 'y' }), /appears twice/)
  rejects(() => fromFolder({ 'a.md': 'a'.repeat(1_000_001) }), /larger than 1 MB/)
  rejects(() => fromFolder(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`f${i}.md`, 'a'.repeat(999_999)]))), /10 MB/)
  rejects(() => fromFolder({ '../x.md': 'x' }), /climbs out/)
  rejects(() => fromFolder({ '': 'x' }), /empty name/)
  rejects(() => fromFolder({ 'C:/x.md': 'x' }), /absolute/)
  rejects(() => fromFolder({ 'a//b.md': 'x' }), /clean relative/)
})

test('manifest: the odd corners', () => {
  const cases: [string, (m: Record<string, any>) => void, RegExp][] = [
    ['guide pointing outside', (m) => { m.guide = '../secret.md' }, /guide file/],
    ['guide is a skill folder', (m) => { m.guide = 'skills/summarize-papers' }, /guide file/],
    ['unknown manifest key', (m) => { m.scripts = { post: 'rm -rf /' } }, /scripts|Unrecognized/i],
    ['auth other than none/bearer', (m) => { m.mcp[0].auth = 'oauth' }, /auth/],
    ['two servers, same id', (m) => { m.mcp.push({ ...m.mcp[0] }) }, /both named papers/],
    ['sixth server', (m) => { m.mcp = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, name: 'S', url: 'https://a.example/m', auth: 'none' })) }, /at most 5 MCP/],
    ['skill listed twice', (m) => { m.skills.push(m.skills[0]) }, /Two skills are both named/],
    ['skill folder climbs out', (m) => { m.skills = ['../x'] }, /climbs out/],
    ['version not semver', (m) => { m.version = 'latest' }, /1\.2\.0/],
    ['homepage over http', (m) => { m.homepage = 'http://a.example' }, /https/],
    ['name of 101 characters', (m) => { m.name = 'n'.repeat(101) }, /name/],
    ['format as a string', (m) => { m.format = '1' }, /must be 1/],
    ['id with an upper-case letter', (m) => { m.id = 'Acme' }, /lowercase/],
    ['id of one character', (m) => { m.id = 'a' }, /2-32/],
    ['21 skills', (m) => { m.skills = Array.from({ length: 21 }, (_, i) => `skills/s${i}`) }, /at most 20 skills/],
    ['a widget', (m) => { m.widgets = [{}] }, /widgets/],
  ]
  for (const [name, patch, re] of cases) assert.match(problems(withEdit(patch)).join('\n'), re, name)
  // an unknown icon is not an error, it becomes the default
  const v = validate(fromFolder(withEdit((m) => { m.icon = 'rocket-ship' })))
  assert.ok(v.ok && v.manifest.icon === 'plug')
  // a Windows-editor BOM does not break the manifest
  const g = goodFolder()
  assert.ok(validate(fromFolder({ ...g, 'boathouse-plugin.json': '\ufeff' + g['boathouse-plugin.json'] })).ok)
  // problems are collected together, not one at a time
  assert.ok(problems({ ...withEdit((m) => { m.version = 'x' }), 'a.py': 'x', 'b.sh': 'x' }).length >= 1)
  assert.ok(problems({ ...goodFolder(), 'a.py': 'x', 'b.sh': 'x' }).length === 2)
})

test('api: bad input gets a 400/404, never a 500, and auth is required', async () => {
  const t = mk()
  const none = { 'content-type': 'application/json' }
  for (const [m, p] of [['POST', '/api/pkgs/stage'], ['GET', '/api/plugins/manage'], ['GET', '/api/pkgs/catalog'], ['DELETE', '/api/pkgs/x'], ['PUT', `/api/plugins/${ID}/enabled`]] as const)
    assert.equal((await t.call(m, p, m === 'GET' || m === 'DELETE' ? undefined : {}, none)).status, 401, p)
  assert.equal((await t.call('POST', '/api/pkgs/stage', {})).status, 400)
  assert.equal((await t.call('POST', '/api/pkgs/stage', { files: { 'a.md': 'x' } })).status, 400) // no manifest
  assert.equal((await t.call('POST', '/api/pkgs/stage', { url: 'x', extra: 1 })).status, 400)
  assert.equal((await t.call('POST', '/api/pkgs/stage', { url: 'https://x.example/a.zip', expectedSha256: 'abc' })).status, 400)
  assert.equal((await t.call('POST', '/api/pkgs/stage', { url: 'http://x.example/a.zip' })).status, 400)
  assert.equal((await t.call('POST', '/api/pkgs/stage', { files: { '../x.md': 'x' } })).status, 400)
  assert.equal((await t.call('POST', '/api/pkgs/stage', { files: { 'a.md': 5 } })).status, 400)
  assert.equal((await t.call('POST', '/api/pkgs/stage', 'not json')).status, 400)
  const zipRes = await t.app.request('/api/pkgs/stage', { method: 'POST', headers: { ...H, 'content-type': 'application/zip' }, body: 'junk' })
  assert.equal(zipRes.status, 400)
  const s = await stageGood(t)
  assert.equal((await t.call('POST', `/api/pkgs/stage/${s.token}/install`, {})).status, 400)
  assert.equal((await t.call('POST', `/api/pkgs/stage/${s.token}/install`, { sha256: 5 })).status, 400)
  assert.equal((await t.call('PUT', `/api/plugins/${ID}/enabled`, { enabled: 'yes' })).status, 400) // body is checked first
  assert.equal((await t.call('PUT', `/api/plugins/${ID}/enabled`, { enabled: true })).status, 404) // not installed
  assert.equal((await t.call('PUT', '/api/plugins/web/enabled', { enabled: 'yes' })).status, 400)
  assert.equal((await t.call('GET', '/api/pkgs/nope')).status, 404)
  assert.equal((await t.call('DELETE', '/api/pkgs/nope')).status, 404)
  assert.equal((await t.call('POST', '/api/pkgs/nope/check', {})).status, 404)
  assert.equal((await t.call('DELETE', '/api/pkgs/stage/garbage')).status, 200)
  assert.equal((await t.call('PUT', '/api/pkgs/catalog', { repo: 'https://evil.example/a/b' })).status, 400)
  assert.equal(t.ctx.settings.get().pluginCatalog, '')
  assert.equal((await t.call('PUT', '/api/pkgs/catalog', { repo: '  acme/plugins  ' })).status, 200)
  assert.equal(t.ctx.settings.get().pluginCatalog, 'acme/plugins')
  assert.equal((await t.call('PUT', '/api/pkgs/catalog', { repo: '' })).status, 200)
  assert.equal(t.ctx.settings.get().pluginCatalog, '')
  const e = (await (await t.call('GET', '/api/pkgs/catalog/entries')).json()) as { entries: unknown[] }
  assert.deepEqual(e.entries, [])
  t.cleanup()
})

test('races: the same token installed twice at once installs once; re-staging the same package is an update', async () => {
  const t = mk()
  const s = await stageGood(t)
  const body = { sha256: s.preview.sha256 }
  const [a, b] = await Promise.all([t.call('POST', `/api/pkgs/stage/${s.token}/install`, body), t.call('POST', `/api/pkgs/stage/${s.token}/install`, body)])
  assert.deepEqual([a.status, b.status].sort(), [201, 404])
  assert.equal(t.ctx.store('pkg_installed').list().length, 1)
  assert.equal(t.ctx.skills.list().length, 1)
  // a second stage of identical content is "up to date" and stages nothing
  const again = await stageGood(t)
  assert.equal(again.update?.upToDate, true)
  assert.equal(again.token, undefined)
  // two different versions staged side by side: installing the second leaves the first usable as a stale token that still installs cleanly
  const s1 = await stageGood(t, withEdit((m) => { m.version = '1.1.0' }))
  const s2 = await stageGood(t, withEdit((m) => { m.version = '1.2.0' }))
  assert.equal((await t.call('POST', `/api/pkgs/stage/${s2.token}/install`, { sha256: s2.preview.sha256 })).status, 201)
  assert.equal((await t.call('POST', `/api/pkgs/stage/${s1.token}/install`, { sha256: s1.preview.sha256 })).status, 201)
  assert.equal(t.ctx.store<{ version: string }>('pkg_installed').list()[0]!.version, '1.1.0')
  assert.equal(t.ctx.store('pkg_installed').list().length, 1)
  assert.deepEqual(fs.readdirSync(path.join(t.root, 'packages')).filter((n) => n.startsWith('.old-')), [])
  t.cleanup()
})

test('update keeps the owner\'s on/off state and the Bots that use it', async () => {
  const t = mk()
  const s = await stageGood(t)
  await t.call('POST', `/api/pkgs/stage/${s.token}/install`, { sha256: s.preview.sha256 })
  await t.call('PUT', `/api/plugins/${encodeURIComponent(ID)}/enabled`, { enabled: true })
  await t.call('PUT', `/api/apps/${ID}/agents/${t.main.id}`, { enabled: true })
  const n = await stageGood(t, withEdit((m) => { m.version = '1.3.0' }))
  assert.equal(n.update?.upToDate, false)
  await t.call('POST', `/api/pkgs/stage/${n.token}/install`, { sha256: n.preview.sha256 })
  assert.equal(t.ctx.settings.get().disabledPlugins.includes(ID), false)
  assert.ok(t.ctx.agents.get(t.main.id)!.plugins!.includes(ID))
  t.cleanup()
})

test('files vanish from disk: needs_review, no preview, no diff, remove still works, accepting the same content repairs it', async () => {
  const t = mk()
  const s = await stageGood(t)
  await t.call('POST', `/api/pkgs/stage/${s.token}/install`, { sha256: s.preview.sha256 })
  fs.rmSync(path.join(t.root, 'packages', 'acme-research'), { recursive: true })
  const rows = (await (await t.call('GET', '/api/plugins/manage')).json()) as AppRow[]
  assert.equal(rows.find((r) => r.id === ID)!.package!.needsReview, true)
  const info = (await (await t.call('GET', '/api/pkgs/acme-research')).json()) as { preview: unknown }
  assert.equal(info.preview, null)
  const again = await stageGood(t)
  assert.equal(again.update?.upToDate, false) // same bytes, but the installed copy is gone: not "up to date"
  assert.equal((await t.call('POST', `/api/pkgs/stage/${again.token}/install`, { sha256: again.preview.sha256 })).status, 201)
  const after = (await (await t.call('GET', '/api/plugins/manage')).json()) as AppRow[]
  assert.equal(after.find((r) => r.id === ID)!.package!.needsReview, undefined)
  fs.rmSync(path.join(t.root, 'packages', 'acme-research'), { recursive: true })
  assert.equal((await t.call('DELETE', '/api/pkgs/acme-research')).status, 200)
  assert.equal(t.ctx.store('pkg_installed').list().length, 0)
  t.cleanup()
})

test('expired staging dirs are swept when the next package is staged', async () => {
  const t = mk()
  let now = Date.now()
  deps.now = () => now
  const s = await stageGood(t)
  const dir = path.join(t.root, 'packages', '.staging', s.token!)
  assert.ok(fs.existsSync(dir))
  now += 16 * 60_000
  await stageGood(t, withEdit((m) => { m.version = '2.0.0' }))
  assert.equal(fs.existsSync(dir), false)
  assert.equal(t.ctx.store('pkg_staged').list().length, 1)
  t.cleanup()
})

test('install refuses an MCP id owned by something else and leaves nothing half-installed', async () => {
  const t = mk()
  await t.ctx.store('mcp_servers').put({ id: 'acme-research-papers', name: 'Mine', url: 'https://mine.example/mcp', hash: '', tools: [] })
  const s = await stageGood(t)
  const r = await t.call('POST', `/api/pkgs/stage/${s.token}/install`, { sha256: s.preview.sha256 })
  assert.equal(r.status, 409)
  assert.equal(t.ctx.skills.list().length, 0)
  assert.equal(t.ctx.store('pkg_installed').list().length, 0)
  assert.equal(fs.existsSync(path.join(t.root, 'packages', 'acme-research')), false)
  t.cleanup()
})

test('migration: an existing data dir whose settings predate the plugin manager still loads with defaults', () => {
  const t = mk()
  const { disabledPlugins: _a, pluginCatalog: _b, ...old } = DEFAULT_SETTINGS
  kvSet(t.ctx.db, 'settings', JSON.stringify(old))
  const s = t.ctx.settings.get()
  assert.deepEqual(s.disabledPlugins, [])
  assert.equal(s.pluginCatalog, '')
  assert.equal(t.ctx.plugins.isOff('mac'), false)
  t.ctx.settings.put({ disabledPlugins: ['mac', 'web'] }, 'owner')
  assert.equal(t.ctx.plugins.isOff('mac'), true)
  assert.equal(t.ctx.plugins.isOff('web'), false) // web is part of Core: put() strips it
  assert.throws(() => t.ctx.settings.put({ disabledPlugins: 'web' as never }, 'owner'))
  // core can never be off, even if a stale settings file says so
  t.ctx.settings.put({ disabledPlugins: ['core'] }, 'owner')
  assert.equal(t.ctx.plugins.isOff('core'), false)
  t.cleanup()
})
