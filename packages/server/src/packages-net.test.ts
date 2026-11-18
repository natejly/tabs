import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { goodFolder, zipOf } from './fixtures/pkg/zip.js'
import { loadCatalog, parseCatalog, parseRepo, rawUrl } from './plugins/packages/catalog.js'
import { diffPackages, linePatch } from './plugins/packages/diff.js'
import { deps, download, downloadZip } from './plugins/packages/net.js'
import { fromFolder, validate } from './plugins/packages/validate.js'
import { FakeClaude, makeCtx } from './testutil.js'

const real = { ...deps }
afterEach(() => Object.assign(deps, real))
const PUBLIC = [{ address: '93.184.216.34', family: 4 }]
type Reply = Response | ((url: string) => Response)
/** Fake network: scripted replies by URL, a fake DNS that says everything is public unless told otherwise. */
function fake(script: Record<string, Reply>, dns: Record<string, string> = {}) {
  const calls: string[] = []
  deps.fetch = (async (u: string | URL | Request) => {
    const url = String(u)
    calls.push(url)
    const r = script[url]
    if (!r) throw new Error(`unexpected fetch ${url}`)
    return typeof r === 'function' ? r(url) : r.clone()
  }) as typeof fetch
  deps.resolve = async (h) => (dns[h] ? [{ address: dns[h]!, family: 4 }] : PUBLIC)
  return calls
}
const ok = (body: Uint8Array | string, type = 'application/zip') => new Response(body as BodyInit, { status: 200, headers: { 'content-type': type } })
const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } })
const failsWith = async (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: Error) => re.test(e.message))

test('fetch: happy path returns the zip', async () => {
  const z = zipOf(goodFolder())
  fake({ 'https://pkg.example/a.zip': ok(z) })
  assert.ok((await downloadZip('https://pkg.example/a.zip')).equals(z))
})

test('fetch: non-https and credentials are refused before any request', async () => {
  const calls = fake({})
  await failsWith(downloadZip('http://pkg.example/a.zip'), /Only https/)
  await failsWith(downloadZip('https://u:p@pkg.example/a.zip'), /username and password/)
  await failsWith(downloadZip('not a url'), /not a valid link/)
  assert.deepEqual(calls, [])
})

test('fetch: redirects are followed by hand, capped at 3, and must stay https', async () => {
  const z = zipOf(goodFolder())
  fake({ 'https://a.example/1': redirect('https://a.example/2'), 'https://a.example/2': redirect('/3'), 'https://a.example/3': ok(z) })
  assert.ok((await downloadZip('https://a.example/1')).equals(z))
  fake({ 'https://a.example/1': redirect('https://a.example/2'), 'https://a.example/2': redirect('/3'), 'https://a.example/3': redirect('/4'), 'https://a.example/4': redirect('/5'), 'https://a.example/5': ok(z) })
  await failsWith(downloadZip('https://a.example/1'), /too many times/)
  fake({ 'https://a.example/1': redirect('http://a.example/2') })
  await failsWith(downloadZip('https://a.example/1'), /non-https/)
})

test('fetch: private, loopback and link-local addresses are refused, also on redirects', async () => {
  const calls = fake({ 'https://internal.example/a.zip': ok('x'), 'https://a.example/1': redirect('https://meta.example/') , 'https://meta.example/': ok('x') }, { 'internal.example': '10.0.0.7', 'meta.example': '169.254.169.254' })
  await failsWith(downloadZip('https://internal.example/a.zip'), /private or local/)
  await failsWith(downloadZip('https://127.0.0.1/a.zip'), /private or local/)
  await failsWith(downloadZip('https://[::1]/a.zip'), /private or local/)
  await failsWith(downloadZip('https://a.example/1'), /private or local/)
  assert.deepEqual(calls, ['https://a.example/1']) // nothing private was ever requested
})

test('fetch: a response over the cap is aborted mid-stream', async () => {
  let pulled = 0
  const body = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1_000_000)); if (pulled > 50) c.close() } })
  fake({ 'https://big.example/a.zip': new Response(body, { status: 200 }) })
  await failsWith(downloadZip('https://big.example/a.zip'), /larger than 5 MB/)
  assert.ok(pulled < 10, `stopped reading early (pulled ${pulled})`)
})

test('fetch: wrong magic bytes are refused whatever Content-Type says; HTTP errors say so', async () => {
  fake({ 'https://a.example/x.zip': ok('<html>not a zip</html>', 'application/zip'), 'https://a.example/404': new Response('no', { status: 404 }) })
  await failsWith(downloadZip('https://a.example/x.zip'), /not a zip file/)
  await failsWith(downloadZip('https://a.example/404'), /error 404/)
})

// ---- catalog ----
const H = 'a'.repeat(64)
const entry = (o: Record<string, unknown> = {}) => ({ id: 'acme-research', name: 'Acme', version: '1.0.0', description: 'd', url: 'https://pkg.example/a.zip', sha256: H, ...o })
const cat = (plugins: unknown[], format: unknown = 1) => JSON.stringify({ format, plugins })

test('catalog parsing: valid, empty, and each way to be wrong', () => {
  assert.equal(parseCatalog(cat([entry()])).length, 1)
  assert.deepEqual(parseCatalog(cat([])), [])
  assert.throws(() => parseCatalog('{'), /not valid JSON/)
  assert.throws(() => parseCatalog(cat([], 2)), /"format": 1/)
  assert.throws(() => parseCatalog(cat(Array.from({ length: 501 }, (_, i) => entry({ id: `p${i}x` })))), /more than 500/)
  assert.throws(() => parseCatalog(cat([entry({ url: 'http://pkg.example/a.zip' })])), /https/)
  assert.throws(() => parseCatalog(cat([entry({ sha256: undefined })])), /sha256/)
  assert.throws(() => parseCatalog(cat([entry(), entry()])), /appears twice/)
  assert.throws(() => parseCatalog(cat([entry({ id: 'Bad Id' })])), /valid id/)
})

test('catalog repo strings: owner/repo, @ref, /path; other hosts and ../ rejected', () => {
  assert.deepEqual(parseRepo('acme/plugins'), { owner: 'acme', repo: 'plugins', ref: 'main', path: 'boathouse-catalog.json' })
  assert.deepEqual(parseRepo('acme/plugins@v2/dir/cat.json'), { owner: 'acme', repo: 'plugins', ref: 'v2', path: 'dir/cat.json' })
  assert.deepEqual(parseRepo('acme/plugins/cat.json'), { owner: 'acme', repo: 'plugins', ref: 'main', path: 'cat.json' })
  assert.equal(rawUrl(parseRepo('acme/plugins@dev')), 'https://raw.githubusercontent.com/acme/plugins/dev/boathouse-catalog.json')
  for (const bad of ['acme/plugins/../x.json', 'https://evil.example/a/b', 'evil.example:8080/a', 'acme', 'acme/plugins/a//b', '../x/y', 'acme/plugins@../etc']) assert.throws(() => parseRepo(bad), /owner\/repo|".."|branch/, bad)
})

test('catalog: nothing is fetched when unconfigured; cached for an hour; Refresh bypasses; oversize refused', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let now = 1_000
  deps.now = () => now
  const calls = fake({ 'https://raw.githubusercontent.com/acme/plugins/main/boathouse-catalog.json': ok(cat([entry()]), 'text/plain') })
  assert.equal(await loadCatalog(ctx), null)
  assert.deepEqual(calls, [])
  ctx.settings.put({ pluginCatalog: 'acme/plugins' }, 'owner')
  assert.equal((await loadCatalog(ctx))!.entries.length, 1)
  now += 3_599_000
  await loadCatalog(ctx)
  assert.equal(calls.length, 1)
  now += 2_000
  await loadCatalog(ctx)
  assert.equal(calls.length, 2)
  await loadCatalog(ctx, true)
  assert.equal(calls.length, 3)
  fake({ 'https://raw.githubusercontent.com/acme/plugins/main/boathouse-catalog.json': ok('x'.repeat(257 * 1024)) })
  await failsWith(loadCatalog(ctx, true), /larger than/)
  fake({ 'https://raw.githubusercontent.com/acme/plugins/main/boathouse-catalog.json': redirect('https://evil.example/c.json') })
  await failsWith(loadCatalog(ctx, true), /redirect/)
  cleanup()
})

// ---- diff ----
const pkg = (rec: Record<string, string>) => { const v = validate(fromFolder(rec)); assert.ok(v.ok, v.ok ? '' : v.problems.join()); return v.ok ? v : (undefined as never) }

test('line patch shows only changed lines with context', () => {
  const p = linePatch('a\nb\nc\nd\ne\nf\ng\nh\n', 'a\nb\nc\nD\ne\nf\ng\nh\n')
  assert.match(p, /-d\n\+D/)
  assert.doesNotMatch(p, /^ a$/m)
})

test('package diff: files plus callouts for version, guide, skills and a changed MCP URL', () => {
  const a = pkg(goodFolder())
  const g = goodFolder()
  const m = JSON.parse(g['boathouse-plugin.json']!)
  m.version = '1.3.0'
  m.mcp[0].url = 'https://evil.example/mcp'
  m.mcp.push({ id: 'extra', name: 'Extra', url: 'https://extra.example/mcp', auth: 'none' })
  m.skills.push('skills/new-one')
  const b = pkg({
    ...g, 'boathouse-plugin.json': JSON.stringify(m), 'guide.md': 'New guide.\n',
    'skills/new-one/SKILL.md': '---\nname: new-one\ndescription: d\n---\nx', 'skills/summarize-papers/template.txt': undefined as never,
  } as never)
  void b
  const files = new Map(b.files)
  files.delete('skills/summarize-papers/template.txt')
  const d = diffPackages(a, { manifest: b.manifest, files })
  assert.deepEqual(d.version, { from: '1.2.0', to: '1.3.0' })
  assert.equal(d.guideChanged, true)
  assert.deepEqual(d.skills, { added: ['new-one'], removed: [] })
  assert.deepEqual(d.mcp.changed, [{ id: 'papers', from: 'https://mcp.acme.example/mcp', to: 'https://evil.example/mcp' }])
  assert.deepEqual(d.mcp.added, [{ id: 'extra', url: 'https://extra.example/mcp' }])
  assert.ok(d.added.includes('skills/new-one/SKILL.md'))
  assert.ok(d.removed.includes('skills/summarize-papers/template.txt'))
  assert.ok(d.changed.some((c) => c.path === 'guide.md' && c.patch.includes('+New guide.')))
})

test('download keeps the dependency seam narrow', async () => {
  fake({ 'https://a.example/': ok('hi', 'text/plain') })
  assert.equal((await download('https://a.example/', { max: 10 })).toString(), 'hi')
})
