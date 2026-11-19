import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { test } from 'node:test'
import { goodFolder, makeZip, zipOf } from './fixtures/pkg/zip.js'
import { fromFolder, LIMITS, PkgError, unzip, validate } from './plugins/packages/validate.js'

const good = goodFolder
const check = (rec: Record<string, string>) => validate(fromFolder(rec))
const problems = (rec: Record<string, string>): string[] => { const v = check(rec); assert.equal(v.ok, false, 'expected problems'); return v.ok ? [] : v.problems }
const edit = (patch: Record<string, unknown>): Record<string, string> => ({ ...good(), 'boathouse-plugin.json': JSON.stringify({ ...JSON.parse(good()['boathouse-plugin.json']!), ...patch }) })
const rejects = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e) => e instanceof PkgError && re.test(e.message))

test('validation: the good package passes and hashes stably regardless of file order', () => {
  const v = check(good())
  assert.equal(v.ok, true)
  if (!v.ok) return
  assert.equal(v.manifest.id, 'acme-research')
  assert.match(v.sha256, /^[0-9a-f]{64}$/)
  const rev = Object.fromEntries(Object.entries(good()).reverse())
  const v2 = check(rev)
  assert.equal(v2.ok && v2.sha256, v.sha256)
  const z = validate(unzip(zipOf(good())))
  assert.equal(z.ok && z.sha256, v.sha256) // compression changes nothing
  const z2 = validate(unzip(makeZip(Object.entries(good()).map(([name, data]) => ({ name, data, store: true })))))
  assert.equal(z2.ok && z2.sha256, v.sha256)
})

const manifestCases: [string, Record<string, unknown>, RegExp][] = [
  ['bad id', { id: 'Bad_Id' }, /id must be/],
  ['unknown format', { format: 2 }, /format/],
  ['bad version', { version: 'one' }, /version must look like/],
  ['http MCP', { mcp: [{ id: 'p', name: 'P', url: 'http://mcp.acme.example/mcp', auth: 'none' }] }, /must start with https/],
  ['IP literal MCP', { mcp: [{ id: 'p', name: 'P', url: 'https://10.0.0.5/mcp', auth: 'none' }] }, /not an IP address/],
  ['localhost MCP', { mcp: [{ id: 'p', name: 'P', url: 'https://localhost/mcp', auth: 'none' }] }, /localhost/],
  ['.local MCP', { mcp: [{ id: 'p', name: 'P', url: 'https://box.local/mcp', auth: 'none' }] }, /\.local/],
  ['credentials MCP', { mcp: [{ id: 'p', name: 'P', url: 'https://u:p@mcp.acme.example/', auth: 'none' }] }, /credentials/],
  ['widgets', { widgets: [{}] }, /widgets must be empty/],
  ['too many skills', { skills: Array.from({ length: 21 }, (_, i) => `skills/s${i}`) }, /at most 20 skills/],
  ['too many MCP', { mcp: Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, name: 'S', url: 'https://x.example/', auth: 'none' })) }, /at most 5 MCP/],
  ['missing skill folder', { skills: ['skills/nope'] }, /skills\/nope has no SKILL\.md/],
]
for (const [name, patch, re] of manifestCases) test(`validation: ${name}`, () => assert.match(problems(edit(patch)).join('\n'), re))

test('validation: missing manifest, bad JSON, manifest inside a folder', () => {
  assert.match(problems({ 'a.md': 'x' }).join(), /no boathouse-plugin\.json/)
  assert.match(problems({ 'boathouse-plugin.json': '{' }).join(), /not valid JSON/)
  assert.match(problems({ 'acme/boathouse-plugin.json': '{}' }).join(), /inside the folder "acme"/)
})

test('validation: bad SKILL.md frontmatter, name/folder mismatch, oversize guide', () => {
  const g = good()
  assert.match(problems({ ...g, 'skills/summarize-papers/SKILL.md': 'no frontmatter' }).join(), /skills\/summarize-papers\/SKILL\.md: SKILL\.md must start with/)
  assert.match(problems({ ...g, 'skills/summarize-papers/SKILL.md': '---\nname: other\ndescription: d\n---\nx' }).join(), /must match its folder name/)
  assert.match(problems({ ...g, 'guide.md': 'x'.repeat(4097) }).join(), /guide\.md is larger than 4 KB/)
})

test('validation: each disallowed file is rejected and named', () => {
  for (const f of ['evil.py', 'run.sh', 'x.js', 'x.ts', 'Makefile', 'img.png', 'lib.dylib']) assert.match(problems({ ...good(), [f]: 'x' }).join(), new RegExp(`${f.replace('.', '\\.')} is not allowed`))
  const bin = new Map([...fromFolder(good())]).set('notes.md', Buffer.from([0xff, 0xfe, 0x00, 0x80]))
  const v = validate(bin)
  assert.ok(!v.ok && /notes\.md is not valid UTF-8/.test(v.problems.join()))
})

test('zip: unsafe entries are refused before anything is read', () => {
  const ok = { name: 'boathouse-plugin.json', data: good()['boathouse-plugin.json']! }
  rejects(() => unzip(makeZip([ok, { name: '../x.md', data: 'x' }])), /climbs out/)
  rejects(() => unzip(makeZip([ok, { name: '/etc/x.md', data: 'x' }])), /absolute/)
  rejects(() => unzip(makeZip([ok, { name: 'a\\b.md', data: 'x' }])), /backslash/)
  rejects(() => unzip(makeZip([ok, { name: 'a\0b.md', data: 'x' }])), /NUL/)
  rejects(() => unzip(makeZip([ok, { name: 'link.md', data: 'target', mode: 0o120777 }])), /symbolic link/)
  rejects(() => unzip(makeZip([ok, { name: 'run.md', data: 'x', mode: 0o100755 }])), /executable bit/)
  rejects(() => unzip(makeZip([ok, { name: 'A.md', data: 'x' }, { name: 'a.MD', data: 'y' }])), /appears twice/)
  rejects(() => unzip(makeZip([ok, { name: 'a/b/c/d/e/f/g.md', data: 'x' }])), /nested more than 6/)
  rejects(() => unzip(makeZip([ok, { name: '.hidden/x.md', data: 'x' }])), /hidden/)
})

test('zip: limits count real bytes (a small bomb that lies about its size)', () => {
  const bomb = zlib.deflateRawSync(Buffer.alloc(2_000_000, 'a'))
  assert.ok(bomb.length < 10_000)
  rejects(() => unzip(makeZip([{ name: 'big.md', data: 'a'.repeat(1024), declaredSize: 1024, rawCompressed: bomb }])), /larger than 1 MB once unpacked/)
  // many honest 1 MB files add up past the 10 MB total
  const files = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.md`, data: 'a'.repeat(900_000) + String(i).repeat(100_000) }))
  rejects(() => unzip(makeZip(files)), /larger than 10 MB once unpacked/)
})

test('zip: entry count, compressed size, corrupt data', () => {
  rejects(() => unzip(makeZip(Array.from({ length: 201 }, (_, i) => ({ name: `f${i}.md`, data: 'x' })))), /more than 200 entries/)
  rejects(() => unzip(Buffer.alloc(5_000_001)), /larger than 5 MB/)
  rejects(() => unzip(Buffer.from('definitely not a zip')), /not a readable zip/)
  const z = zipOf(good())
  z[60] ^= 0xff // flip a byte inside the first entry's data
  rejects(() => unzip(z), /corrupt|not a readable/)
  rejects(() => unzip(z.subarray(0, z.length - 30)), /not a readable/)
})

test('zip: nothing is written anywhere while reading (pure in-memory)', () => {
  // A private TMPDIR: anything unzip wrote via os.tmpdir() would land here, and no other test can touch it.
  const priv = fs.mkdtempSync(path.join(os.tmpdir(), 'zipsafe-'))
  const prev = process.env.TMPDIR
  process.env.TMPDIR = priv
  try {
    assert.equal(os.tmpdir(), priv)
    assert.throws(() => unzip(makeZip([{ name: '../escape.md', data: 'x' }])))
    assert.deepEqual(fs.readdirSync(priv), [])
  } finally {
    if (prev === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = prev
    fs.rmSync(priv, { recursive: true })
  }
  void LIMITS
})
