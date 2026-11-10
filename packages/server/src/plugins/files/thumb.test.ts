import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { renderHtmlPng, withRenderCsp, type Runner } from '../../uploads/sandboxRender.js'
import { canvases } from '../canvas/tools.js'
import { createThumbs, textSvg, thumbItem, type Out } from './thumb.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'thumbt-'))
const svg = (n: string): Out => ({ bytes: Buffer.from(n), type: 'image/svg+xml' })

test('cache hit per version, new version regenerates', async () => {
  const dir = tmp()
  let n = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => svg(`r${++n}`) })
  const s = () => ({ name: 'a.md', text: 'x' })
  assert.equal((await t.get('f-1-1', s))!.bytes.toString(), 'r1')
  assert.equal((await t.get('f-1-1', s))!.bytes.toString(), 'r1')
  assert.equal(n, 1)
  assert.equal((await t.get('f-1-2', s))!.bytes.toString(), 'r2')
  fs.rmSync(dir, { recursive: true })
})

test('eviction drops the oldest over the cap', async () => {
  const dir = tmp()
  const t = createThumbs({ dir, cap: 25, render: async () => svg('0123456789') })
  for (const k of ['a', 'b', 'c']) { await t.get(k, () => ({ name: 'x.md', text: '' })); await new Promise((r) => setTimeout(r, 15)) }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['b.svg', 'c.svg'])
  fs.rmSync(dir, { recursive: true })
})

test('at most 2 renders at once; one key shares a render', async () => {
  const dir = tmp()
  let cur = 0, max = 0, calls = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => { calls++; max = Math.max(max, ++cur); await new Promise((r) => setTimeout(r, 20)); cur--; return svg('x') } })
  await Promise.all([...'abcdef'].map((k) => t.get(k, () => ({ name: 'x.md', text: '' }))).concat(t.get('a', () => undefined)))
  assert.equal(max, 2)
  assert.equal(calls, 6)
  fs.rmSync(dir, { recursive: true })
})

test('a failed render is a miss, not a throw', async () => {
  const dir = tmp()
  const t = createThumbs({ dir, cap: 1e6, render: async () => { throw new Error('boom') } })
  assert.equal(await t.get('k', () => ({ name: 'x.pdf' })), undefined)
  fs.rmSync(dir, { recursive: true })
})

test('svg escapes text and caps the lines', () => {
  const s = textSvg('<b>&"t"', '<script>alert(1)</script>\n' + 'l\n'.repeat(40))
  assert.ok(!s.includes('<script>') && !s.includes('<b>'))
  assert.match(s, /&lt;script&gt;/)
  assert.equal((s.match(/<text /g) ?? []).length, 15)
})

test('a throwing render never crashes and a new version is retried', async () => {
  const dir = tmp()
  let n = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => { if (++n === 1) throw new Error('boom'); return svg('ok') } })
  assert.equal(await t.get('canvas2-c-1', () => ({ name: 'a.html', page: '<p/>' })), undefined)
  assert.equal(await t.get('canvas2-c-1', () => ({ name: 'a.html', page: '<p/>' })), undefined) // pinned miss for that version only
  assert.equal((await t.get('canvas2-c-2', () => ({ name: 'a.html', page: '<p/>' })))!.bytes.toString(), 'ok')
  fs.rmSync(dir, { recursive: true })
})

test('sandboxRender: CSP first, minimal env, timeout; unset bin is undefined', async () => {
  const seen: { input?: string; env?: NodeJS.ProcessEnv; timeout?: number; args?: string[] } = {}
  const run: Runner = async (_b, args, o) => { Object.assign(seen, { input: o.input, env: o.env, timeout: o.timeout, args }); fs.writeFileSync(args[args.indexOf('--out') + 1]!, 'PNG') }
  process.env.SECRET_X = 's'
  const png = await renderHtmlPng('<h1>x</h1>', { width: 10, height: 20, bin: '/x/render', run })
  assert.equal(png!.toString(), 'PNG')
  assert.ok(seen.input!.startsWith('<meta http-equiv="Content-Security-Policy"') && seen.input!.includes("connect-src 'none'") && seen.input!.endsWith('<h1>x</h1>'))
  assert.deepEqual(Object.keys(seen.env!).sort(), ['HOME', 'PATH', 'TMPDIR'])
  assert.ok(seen.timeout! > 0)
  const failing: Runner = async () => { throw new Error('x') }
  assert.equal(await renderHtmlPng('<p/>', { width: 1, height: 1, bin: '/x', run: failing }), undefined)
  delete process.env.BOATHOUSE_RENDER_BIN
  assert.equal(await renderHtmlPng('<p/>', { width: 1, height: 1 }), undefined)
  delete process.env.SECRET_X
})

test('tsx canvas thumbItem carries the kit and compiled module', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const kit = path.join(tmp(), 'runtime.js')
  fs.writeFileSync(kit, 'window.__KIT=1')
  process.env.BOATHOUSE_CANVAS_KIT = kit
  try {
    canvases(ctx).put({ id: 'ct', agentId: 'a', title: 'T', version: 2, format: 'tsx', html: 'export default () => null', createdAt: 1, updatedAt: 1 } as never)
    const it = thumbItem(ctx, 'canvas', 'ct')!
    assert.equal(it.key, 'canvas2-ct-2')
    const s = it.src()!
    assert.ok(s.page!.includes('window.__KIT=1') && s.page!.includes('cv-js') && s.page!.includes('exports'))
    delete process.env.BOATHOUSE_CANVAS_KIT
    assert.equal(it.src(), undefined) // no kit: placeholder
  } finally { delete process.env.BOATHOUSE_CANVAS_KIT; cleanup() }
})

test('withRenderCsp keeps a leading doctype first, CSP before everything else', () => {
  const a = withRenderCsp('<!doctype html><p>x</p>')
  assert.ok(a.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"') && a.endsWith('<p>x</p>'))
  assert.ok(withRenderCsp('  <!DOCTYPE html>\n<script>1</script>').indexOf('Content-Security-Policy') < 40)
  assert.ok(withRenderCsp('<p>x</p>').startsWith('<meta http-equiv="Content-Security-Policy"'))
})
