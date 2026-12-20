import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { addHostRoot, hostConfine, hostFolderRoutes, hostRoots, removeHostRoot } from './hostfolders.js'
import { FileRefused, listDir, readFile } from './worktreefiles.js'

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hf-')))
after(() => fs.rmSync(tmp, { recursive: true, force: true }))
const data = path.join(tmp, 'data'); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'server.json'), '{"token":"x"}')
// /a/b is the approved root; /a/bc is a sibling that only shares its prefix; /a/b/up escapes by a link
const a = path.join(tmp, 'a'); const b = path.join(a, 'b'); const bc = path.join(a, 'bc')
fs.mkdirSync(path.join(b, 'sub'), { recursive: true }); fs.mkdirSync(bc)
fs.writeFileSync(path.join(b, 'ok.txt'), 'inside'); fs.writeFileSync(path.join(b, 'sub', 'deep.txt'), 'deep'); fs.writeFileSync(path.join(b, '.env'), 'KEY=1')
fs.writeFileSync(path.join(bc, 'secret.txt'), 'PREFIX TRICK')
fs.symlinkSync(path.join(bc, 'secret.txt'), path.join(b, 'link-file')); fs.symlinkSync(bc, path.join(b, 'link-dir')); fs.symlinkSync(data, path.join(b, 'link-data'))

const mkCtx = (): Ctx => {
  const rows = new Map<string, unknown>()
  return { cfg: { dataRoot: data }, store: () => ({ get: (id: string) => rows.get(id), put: (r: { id: string }) => rows.set(r.id, r), del: (id: string) => rows.delete(id), list: () => [...rows.values()] }), audit: { log: () => {} } } as unknown as Ctx
}
const refused = (fn: () => unknown, status: number) => assert.throws(fn, (e) => e instanceof FileRefused && e.status === status)

test('a picked folder joins the list by realpath once; the disk top, a missing path, a file and Tabs data are refused', () => {
  const ctx = mkCtx()
  const r = addHostRoot(ctx, path.join(b, 'sub', '..'))
  assert.equal(r.path, b)
  assert.equal(addHostRoot(ctx, b).id, r.id)
  assert.equal(hostRoots(ctx).length, 1)
  for (const bad of ['/', path.join(tmp, 'nope'), path.join(b, 'ok.txt'), data, path.join(data, '..', 'data'), 'relative/dir', '', 5, `${b}\0`, path.join(os.homedir(), '.ssh')]) assert.throws(() => addHostRoot(ctx, bad), /./, String(bad))
})

test('reads are confined to the root: .., a sibling that shares the prefix, links out, secrets and absolute paths', async () => {
  const ctx = mkCtx()
  const c = hostConfine(ctx, addHostRoot(ctx, b).id)
  assert.equal(readFile(c, 'ok.txt').text, 'inside')
  assert.equal(readFile(c, 'sub/deep.txt').text, 'deep')
  refused(() => readFile(c, '../bc/secret.txt'), 400) // ..
  refused(() => readFile(c, path.join(bc, 'secret.txt')), 400) // absolute, and /a/bc against /a/b
  refused(() => readFile(c, 'link-file'), 403) // a link to the prefix sibling
  refused(() => readFile(c, 'link-dir/secret.txt'), 403)
  refused(() => readFile(c, 'link-data/server.json'), 403)
  refused(() => readFile(c, '.env'), 403)
  refused(() => readFile(c, 'sub/../../bc/secret.txt'), 400)
  const l = await listDir(c, '', false)
  assert.deepEqual(l.entries.map((e) => e.name).sort(), ['.env', 'link-data', 'link-dir', 'link-file', 'ok.txt', 'sub'])
  assert.ok(l.entries.filter((e) => e.name.startsWith('link-')).every((e) => e.blocked), 'links out are listed but blocked')
  await assert.rejects(listDir(c, '../bc', false), (e) => e instanceof FileRefused && e.status === 400)
})

test('an unknown id, a removed root and a root swapped for a link are refused at once', () => {
  const ctx = mkCtx()
  refused(() => hostConfine(ctx, 'hf0000000000'), 404)
  const row = addHostRoot(ctx, b)
  assert.ok(hostConfine(ctx, row.id))
  assert.ok(removeHostRoot(ctx, row.id))
  refused(() => hostConfine(ctx, row.id), 404) // revoked
  assert.equal(removeHostRoot(ctx, row.id), false)
  const moved = path.join(tmp, 'm'); fs.mkdirSync(moved)
  const row2 = addHostRoot(ctx, moved)
  fs.rmSync(moved, { recursive: true }); fs.symlinkSync(bc, moved)
  refused(() => hostConfine(ctx, row2.id), 409) // approved folder replaced by a link to another
})

test('the routes are owner only; add, list, read and remove work for the owner and nothing writes', async () => {
  const ctx = mkCtx()
  const mk = (kind?: string) => { const app = new Hono(); app.use('*', async (cx, next) => { if (kind) (cx as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() }); app.onError((e, cx) => cx.json({ error: e.message }, (e as { status?: 400 }).status ?? 500)); hostFolderRoutes(app, ctx); return app }
  const call = (app: Hono, m: string, p: string, body?: unknown) => app.request(p, { method: m, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  for (const kind of ['device', 'webhook', 'agent', undefined]) {
    const app = mk(kind)
    for (const [m, p, body] of [['GET', '/api/claude-code/host-folders'], ['POST', '/api/claude-code/host-folders', { path: b }], ['DELETE', '/api/claude-code/host-folders/hfx'], ['GET', '/api/claude-code/host-folders/hfx/files'], ['GET', '/api/claude-code/host-folders/hfx/file?path=ok.txt']] as const) assert.equal((await call(app, m, p, body)).status, 403, `${kind} ${m} ${p}`)
  }
  assert.equal(hostRoots(ctx).length, 0)
  const o = mk('owner')
  const made = await (await call(o, 'POST', '/api/claude-code/host-folders', { path: b })).json() as { id: string }
  const f = await (await call(o, 'GET', `/api/claude-code/host-folders/${made.id}/file?path=ok.txt`)).json() as { text: string; version?: string }
  assert.equal(f.text, 'inside'); assert.equal(f.version, undefined, 'no version: not editable')
  assert.equal((await call(o, 'GET', `/api/claude-code/host-folders/${made.id}/file?path=..%2Fbc%2Fsecret.txt`)).status, 400)
  assert.equal((await call(o, 'GET', `/api/claude-code/host-folders/hfunknown/files`)).status, 404)
  assert.equal((await call(o, 'PUT', `/api/claude-code/host-folders/${made.id}/file`, { path: 'ok.txt', text: 'x' })).status, 404, 'no write route')
  assert.equal((await call(o, 'DELETE', `/api/claude-code/host-folders/${made.id}`)).status, 200)
  assert.equal((await call(o, 'GET', `/api/claude-code/host-folders/${made.id}/files`)).status, 404)
})
