import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import { HttpError } from './util.js'
import { goodFolder, makeZip } from './fixtures/pkg/zip.js'
import { install, setOff, stage } from './plugins/packages/store.js'
import { checkSignature, contentHash, SIGNATURE, signFiles, trust, verifySignature, type TrustedKey } from './plugins/packages/signing.js'
import { fromFolder, unzip, validate } from './plugins/packages/validate.js'
import { FakeClaude, makeCtx } from './testutil.js'

const real = trust.keys
afterEach(() => { trust.keys = real })

const spkiOf = (k: crypto.KeyObject) => k.export({ type: 'spki', format: 'der' })
const idOf = (der: Buffer) => crypto.createHash('sha256').update(der).digest('base64url')
const ed = crypto.generateKeyPairSync('ed25519')
const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = crypto.generateKeyPairSync('ed25519')
const pem = (k: crypto.KeyObject) => k.export({ type: 'pkcs8', format: 'pem' }) as string
const trusted = (k: crypto.KeyPairKeyObjectResult, algorithm: TrustedKey['algorithm']): TrustedKey => { const der = spkiOf(k.publicKey); return { id: idOf(der), algorithm, spki: der.toString('base64') } }
const EDK = trusted(ed, 'ED25519')
const RSAK = trusted(rsa, 'RSA_PKCS1_SHA256')
beforeEach(() => { trust.keys = [EDK, RSAK] })

type Rec = Record<string, string>
const sign = (rec: Rec, k: crypto.KeyPairKeyObjectResult = ed, keyId = idOf(spkiOf(k.publicKey))): Rec => {
  const files = fromFolder(rec, true)
  return { ...rec, [SIGNATURE]: JSON.stringify(signFiles(files, pem(k.privateKey), keyId)) }
}
const mk = () => { const m = makeCtx(new FakeClaude([])); m.ctx.settings.put({ allowUnsignedPlugins: DEFAULT_SETTINGS.allowUnsignedPlugins }, 'owner'); return { ...m, id: 'pkg:acme-research' } } // makeCtx opts in for the older suites; here the product default applies
const origin = { kind: 'local' as const, value: 'test' }
const refused = (fn: () => unknown, re: RegExp, status = 400) => assert.throws(fn, (e) => e instanceof HttpError && e.status === status && re.test(e.message))
const stagedDirs = (t: ReturnType<typeof mk>) => { const d = path.join(t.root, 'packages', '.staging'); return fs.existsSync(d) ? fs.readdirSync(d) : [] }
const doInstall = async (t: ReturnType<typeof mk>, rec: Rec) => { const s = stage(t.ctx, { files: fromFolder(rec, true), origin }); return install(t.ctx, s.token!, s.preview.sha256) }
const status = (t: ReturnType<typeof mk>) => t.ctx.plugins.status(t.ctx.plugins.get(t.id)!)
const claudeFixture = (): Rec => ({
  '.claude-plugin/plugin.json': JSON.stringify({ name: 'Hello Plugin', version: '1.2.3', description: 'Says hello', author: { name: 'Ann' }, homepage: 'https://example.com' }),
  'skills/hello/SKILL.md': '---\nname: hello\ndescription: Say hello\n---\nSay hello.',
  '.mcp.json': JSON.stringify({ mcpServers: { remote: { type: 'http', url: 'https://mcp.example.com/mcp' }, local: { command: 'node', args: ['x.js'] } } }),
  'hooks/hooks.json': JSON.stringify({ hooks: {
    Stop: [{ matcher: '*', hooks: [{ type: 'mcp_tool', server: 'remote', tool: 'notify', input: { a: 1 }, timeout: 5, extra: 'dropped' }, { type: 'mcp_tool', server: 'local', tool: 'x' }, { type: 'command', command: 'echo hi' }] }],
    PreToolUse: [{ hooks: [{ type: 'command', command: 'rm -rf /' }] }],
  } }),
  'commands/do.md': 'do it',
})
const claudeZip = (extra: Rec = {}) => makeZip([...Object.entries({ ...claudeFixture(), ...extra }).map(([name, data]) => ({ name, data })), { name: 'scripts/run.sh', data: '#!/bin/sh', mode: 0o100755 }])

test('pinned key id is base64url(sha256(spki))', () => {
  const k = real[0]!
  assert.equal(k.id, idOf(Buffer.from(k.spki, 'base64')))
  assert.equal(k.algorithm, 'ED25519')
})

test('signFiles output verifies; RSA too; tampered hash and a changed algorithm do not', () => {
  const files = fromFolder(goodFolder(), true)
  for (const [k, kk] of [[ed, EDK], [rsa, RSAK]] as const) {
    const sig = signFiles(files, pem(k.privateKey), kk.id)
    assert.deepEqual(verifySignature(sig, contentHash(files)), { ok: true, keyId: kk.id })
    assert.equal(verifySignature({ ...sig, sha256: 'a'.repeat(64) }, contentHash(files)).ok, false)
    assert.equal(verifySignature({ ...sig, algorithm: sig.algorithm === 'ED25519' ? 'RSA_PKCS1_SHA256' : 'ED25519' }, contentHash(files)).ok, false)
  }
})

test('signed package stages, installs and is ready with the unsigned switch off (ed25519 and RSA)', async () => {
  for (const k of [ed, rsa]) {
    const t = mk()
    assert.equal(t.ctx.settings.get().allowUnsignedPlugins, false)
    const rec = sign(goodFolder(), k)
    const s = stage(t.ctx, { files: fromFolder(rec, true), origin })
    assert.equal(s.preview.signature.state, 'signed')
    assert.equal(s.preview.format, 'boathouse')
    const row = await install(t.ctx, s.token!, s.preview.sha256)
    assert.ok(row.signature)
    setOff(t.ctx, t.id, false)
    assert.equal(status(t).state, 'ready')
    assert.ok(t.ctx.skills.list().length > 0)
  }
})

test('a file changed after signing is refused even with the switch on; nothing is staged', () => {
  const t = mk()
  t.ctx.settings.put({ allowUnsignedPlugins: true }, 'owner')
  const rec = sign(goodFolder())
  rec['guide.md'] = (rec['guide.md'] ?? '') + ' tampered'
  refused(() => stage(t.ctx, { files: fromFolder(rec, true), origin }), /signature check failed: the files do not match the signature/)
  assert.deepEqual(stagedDirs(t), [])
})

test('a zip altered after signing is refused and nothing is staged', () => {
  const t = mk()
  t.ctx.settings.put({ allowUnsignedPlugins: true }, 'owner')
  const rec = sign(goodFolder())
  const zip = makeZip(Object.entries(rec).map(([name, data]) => ({ name, data, store: true })))
  const at = zip.indexOf(Buffer.from('Acme'))
  assert.ok(at > 0)
  zip[at] = 0x42
  assert.throws(() => unzip(zip, true), /corrupt/) // CRC catches it before the signature even matters
  assert.deepEqual(stagedDirs(t), [])
})

test('wrong key, unknown key id and algorithm mismatch are refused', () => {
  const t = mk()
  t.ctx.settings.put({ allowUnsignedPlugins: true }, 'owner')
  const go = (rec: Rec, re: RegExp) => refused(() => stage(t.ctx, { files: fromFolder(rec, true), origin }), re)
  go(sign(goodFolder(), other, EDK.id), /signature is not valid/) // another key claiming a trusted id
  go(sign(goodFolder(), other), /key Tabs does not trust/)
  const rec = sign(goodFolder())
  const sig = JSON.parse(rec[SIGNATURE]!)
  go({ ...rec, [SIGNATURE]: JSON.stringify({ ...sig, algorithm: 'RSA_PKCS1_SHA256' }) }, /wrong algorithm/)
  go({ ...rec, [SIGNATURE]: JSON.stringify({ ...sig, extra: 1 }) }, /expected format/)
  go({ ...rec, [SIGNATURE]: 'nope' }, /not valid JSON/)
  assert.equal(checkSignature(fromFolder(rec, true)).state, 'signed')
})

test('unsigned: refused with the switch off, installs with it on, and turning it off again disables it', async () => {
  const t = mk()
  refused(() => stage(t.ctx, { files: fromFolder(goodFolder(), true), origin }), /not signed by Tabs.*Allow unsigned plugins/)
  t.ctx.settings.put({ allowUnsignedPlugins: true }, 'owner')
  const row = await doInstall(t, goodFolder())
  assert.equal(row.signature, undefined)
  setOff(t.ctx, t.id, false)
  assert.equal(status(t).state, 'ready')
  const skill = t.ctx.skills.list()[0]!
  assert.equal(t.ctx.plugins.skillOk(skill), true)
  t.ctx.settings.put({ allowUnsignedPlugins: false }, 'owner')
  const st = status(t)
  assert.equal(st.state, 'error')
  assert.match(st.state === 'error' ? st.error : '', /Unsigned plugin\. Turn on "Allow unsigned plugins"/)
  assert.equal(t.ctx.plugins.skillOk(skill), false)
})

test('install re-checks the policy: a staged package is refused after the switch goes off or its signature is touched', async () => {
  const t = mk()
  t.ctx.settings.put({ allowUnsignedPlugins: true }, 'owner')
  const s = stage(t.ctx, { files: fromFolder(goodFolder(), true), origin })
  t.ctx.settings.put({ allowUnsignedPlugins: false }, 'owner')
  await assert.rejects(() => install(t.ctx, s.token!, s.preview.sha256), /not signed by Tabs/)
  const signed = stage(t.ctx, { files: fromFolder(sign(goodFolder()), true), origin })
  const dir = fs.readdirSync(path.join(t.root, 'packages', '.staging')).map((n) => path.join(t.root, 'packages', '.staging', n)).find((d) => fs.existsSync(path.join(d, SIGNATURE)))!
  const f = path.join(dir, SIGNATURE)
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/"signature": ?"./, (m) => m.slice(0, -1) + (m.endsWith('A') ? 'B' : 'A')))
  await assert.rejects(() => install(t.ctx, signed.token!, signed.preview.sha256), /signature check failed/)
})

test('an installed signed package whose file changes on disk needs review', async () => {
  const t = mk()
  await doInstall(t, sign(goodFolder()))
  setOff(t.ctx, t.id, false)
  assert.equal(status(t).state, 'ready')
  fs.appendFileSync(path.join(t.root, 'packages', 'acme-research', 'guide.md'), 'x')
  assert.equal(status(t).state, 'needs_review')
})

test('an installed signed package whose key stops being trusted shows a signature error', async () => {
  const t = mk()
  await doInstall(t, sign(goodFolder()))
  setOff(t.ctx, t.id, false)
  trust.keys = []
  const st = status(t)
  assert.equal(st.state, 'error')
  assert.match(st.state === 'error' ? st.error : '', /Signature check failed: signed with a key Tabs does not trust\. Remove and reinstall it\./)
})

test('Claude Code plugin: mapped, unsupported parts listed, installs and the skill exists', async () => {
  const t = mk()
  t.ctx.settings.put({ allowUnsignedPlugins: true }, 'owner')
  const s = stage(t.ctx, { files: unzip(claudeZip(), true), origin })
  const p = s.preview
  assert.equal(p.format, 'claude-code')
  assert.equal(p.id, 'hello-plugin')
  assert.deepEqual(p.skills.map((x) => x.name), ['hello'])
  assert.deepEqual(p.mcp.map((m) => m.url), ['https://mcp.example.com/mcp'])
  const paths = p.skipped.map((x) => x.path)
  assert.deepEqual(p.hooks, [{ event: 'Stop', server: 'remote', tool: 'notify' }]) // kept: the mcp_tool hook on the loaded http server
  assert.ok(p.skipped.some((x) => x.path === 'hooks/hooks.json#Stop' && /"local".*MCP server is not loaded/.test(x.reason)))
  assert.ok(p.skipped.some((x) => x.path === 'hooks/hooks.json#PreToolUse' && /the PreToolUse event is not supported/.test(x.reason)))
  assert.ok(p.skipped.some((x) => /runs a shell command; Tabs does not run plugin shell hooks/.test(x.reason)))
  for (const want of ['.mcp.json#local', 'scripts/run.sh']) assert.ok(paths.includes(want), `${want} in ${paths.join()}`)
  assert.ok(p.skipped.some((x) => /runs a local program/.test(x.reason)))
  await install(t.ctx, s.token!, p.sha256)
  assert.ok(t.ctx.skills.has('hello'))
  assert.ok(fs.existsSync(path.join(t.root, 'packages', 'hello-plugin', '.claude-plugin', 'plugin.json')))
  assert.equal(fs.existsSync(path.join(t.root, 'packages', 'hello-plugin', 'scripts')), false)
})

test('Claude Code plugin: a signed one installs with the switch off; boathouse-plugin.json wins when both exist', async () => {
  const t = mk()
  const rec = sign(claudeFixture())
  const s = stage(t.ctx, { files: fromFolder(rec, true), origin })
  assert.equal(s.preview.signature.state, 'signed')
  await install(t.ctx, s.token!, s.preview.sha256)
  setOff(t.ctx, 'pkg:hello-plugin', false)
  assert.equal(t.ctx.plugins.status(t.ctx.plugins.get('pkg:hello-plugin')!).state, 'ready')
  const both = validate(fromFolder({ ...goodFolder(), '.claude-plugin/plugin.json': '{"name":"zzz"}' }, true))
  assert.ok(both.ok && both.format === 'boathouse' && both.manifest.id === 'acme-research')
})

test('Claude Code plugin: variables, sse, bad names and escaping paths', () => {
  const v = (mcp: unknown, extra: Rec = {}) => validate(fromFolder({ ...claudeFixture(), '.mcp.json': JSON.stringify(mcp), ...extra }, true))
  const r = v({ a: { url: 'https://x.example.com/${TOKEN}' }, b: { type: 'sse', url: 'https://x.example.com/sse' }, c: { url: 'http://x.example.com/' }, d: { type: 'http', url: 'https://d.example.com/', headers: { Authorization: 'Bearer secret' } } })
  assert.ok(r.ok)
  if (r.ok) { assert.deepEqual(r.manifest.mcp, [{ id: 'd', name: 'd', url: 'https://d.example.com/', auth: 'bearer' }]); assert.equal(r.skipped.filter((s) => s.path.startsWith('.mcp.json#')).length, 3) }
  assert.equal(validate(fromFolder({ '.claude-plugin/plugin.json': '{"name":"1"}' }, true)).ok, false)
  assert.throws(() => fromFolder({ ...claudeFixture(), '../evil.md': 'x' }, true), /climbs out/) // hard errors stay hard
  assert.throws(() => unzip(makeZip([{ name: 'a\\b.md', data: 'x' }]), true), /backslash/)
})

test('a Tabs package still fails on hidden, executable and binary files (same messages)', () => {
  const g = goodFolder()
  const bad = (v: ReturnType<typeof validate>) => (v.ok ? '' : v.problems.join('\n'))
  assert.match(bad(validate(fromFolder({ ...g, '.hidden/x.md': 'x' }, true))), /hidden or tooling/)
  assert.match(bad(validate(unzip(makeZip([...Object.entries(g).map(([name, data]) => ({ name, data })), { name: 'run.md', data: 'x', mode: 0o100755 }]), true))), /executable bit/)
  const both = validate(fromFolder({ ...g, '.mcp.json': '{}' }, true)) // Claude Code files next to a Tabs manifest are just not loaded
  assert.ok(both.ok && both.skipped.some((s) => s.path === '.mcp.json') && !both.files.has('.mcp.json'))
})

test('mcp-packages-12: a Claude Code plugin header other than a bearer Authorization is kept as that header, never as a bearer token', () => {
  const v = (headers: unknown) => { const r = validate(fromFolder({ ...claudeFixture(), '.mcp.json': JSON.stringify({ a: { type: 'http', url: 'https://a.example.com/', headers } }) }, true)); assert.ok(r.ok); return r.ok ? r : (undefined as never) }
  assert.deepEqual(v({ 'X-API-Key': 'sk-1' }).manifest.mcp, [{ id: 'a', name: 'a', url: 'https://a.example.com/', auth: 'header', auth_header: 'X-API-Key' }])
  assert.deepEqual(v({ Authorization: 'Basic abc' }).manifest.mcp, [{ id: 'a', name: 'a', url: 'https://a.example.com/', auth: 'header', auth_header: 'Authorization' }])
  assert.deepEqual(v({ authorization: 'bearer ${TOKEN}' }).manifest.mcp, [{ id: 'a', name: 'a', url: 'https://a.example.com/', auth: 'bearer' }])
  assert.deepEqual(v(undefined).manifest.mcp, [{ id: 'a', name: 'a', url: 'https://a.example.com/', auth: 'none' }])
  for (const bad of [{ 'X-A': '1', 'X-B': '2' }, { Host: 'evil.example' }, { 'Content-Type': 'x' }, { 'Mcp-Session-Id': 'x' }, { 'X Bad': '1' }, { 'X-Ünï': '1' }]) {
    const r = v(bad)
    assert.deepEqual(r.manifest.mcp, [], JSON.stringify(bad)) // listed as skipped, not imported
    assert.ok(r.skipped.some((x) => x.path === '.mcp.json#a'))
  }
  // a Tabs manifest cannot claim a protocol-owned header, or half of the pair
  const bad = (mcp: Record<string, unknown>) => { const g = goodFolder(); const m = JSON.parse(g['boathouse-plugin.json']!); m.mcp = [{ id: 'r', name: 'R', url: 'https://mcp.acme.example/mcp', ...mcp }]; const r = validate(fromFolder({ ...g, 'boathouse-plugin.json': JSON.stringify(m) })); return r.ok ? '' : r.problems.join('\n') }
  assert.equal(bad({ auth: 'header', auth_header: 'X-Key' }), '')
  assert.match(bad({ auth: 'header', auth_header: 'Host' }), /cannot be set/)
  assert.match(bad({ auth: 'header' }), /needs auth_header/)
  assert.match(bad({ auth: 'bearer', auth_header: 'X-Key' }), /needs auth_header/)
})

test('mcp-packages-06: package integrity is hashed once, not on every status; a change on disk is still caught', async () => {
  const t = mk()
  await doInstall(t, sign(goodFolder()))
  setOff(t.ctx, t.id, false)
  const row = () => t.ctx.plugins.get(t.id)!
  assert.equal(status(t).state, 'ready')
  const reads: string[] = []
  const orig = fs.readFileSync
  ;(fs as { readFileSync: unknown }).readFileSync = (f: unknown, ...a: unknown[]) => { reads.push(String(f)); return (orig as (...x: unknown[]) => unknown)(f, ...a) }
  try {
    for (let i = 0; i < 25; i++) assert.equal(t.ctx.plugins.status(row()).state, 'ready')
    assert.equal(reads.filter((r) => r.includes(`${path.sep}packages${path.sep}acme-research${path.sep}`)).length, 0, 'no package file was read again')
  } finally { ;(fs as { readFileSync: unknown }).readFileSync = orig }
  fs.appendFileSync(path.join(t.root, 'packages', 'acme-research', 'guide.md'), 'x') // same size class of edit: still seen (ctime and size move)
  assert.equal(status(t).state, 'needs_review')
  assert.equal(status(t).state, 'needs_review')
})
