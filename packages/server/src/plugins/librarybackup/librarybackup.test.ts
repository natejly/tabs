import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, mintTestDevice } from '../../testutil.js'
import { stageBuffer } from '../../uploads/blobs.js'
import { uid } from '../../util.js'
import { canvases, deleteCanvas, writeVersion } from '../canvas/tools.js'
import { createCrew } from '../crew/store.js'
import { storeLibraryUpload } from '../files/libupload.js'
import { createFile, deleteFile, files, writeFile } from '../files/tools.js'
import { accounts, FULL_PERMS, LEGACY_SCOPES, net, sealRefresh } from '../google/client.js'
import { driveDeps } from './drive.js'
import { fileBytes, sha256, sidecarOf } from './engine.js'
import plugin, { tick } from './index.js'

// ---- a fake Google Drive: folders, files, appProperties, multipart and resumable uploads, failure injection ----
interface F { id: string; name: string; mimeType: string; parents: string[]; trashed?: boolean; appProperties?: Record<string, string>; content?: Buffer }
let drive: Map<string, F>
let uploads: { name: string; id: string }[]
let inject: ((m: { method: string; url: URL; name?: string }) => Response | undefined) | undefined
let n = 0
const real = net.fetch
const realDeps = { ...driveDeps }
const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } })
const out = (f: F) => ({ id: f.id, name: f.name, parents: f.parents, trashed: !!f.trashed, ...(f.appProperties ? { appProperties: f.appProperties } : {}) })
const sessions = new Map<string, { id?: string; meta: Partial<F>; add?: string; remove?: string }>()

function parseMultipart(body: Buffer, type: string): { meta: Partial<F>; content: Buffer } {
  const b = /boundary=(.+)$/.exec(type)![1]!
  const h1 = body.indexOf('\r\n\r\n') + 4
  const sep = body.indexOf(`\r\n--${b}\r\n`, h1)
  const meta = JSON.parse(body.subarray(h1, sep).toString('utf8'))
  const h2 = body.indexOf('\r\n\r\n', sep) + 4
  const end = body.lastIndexOf(`\r\n--${b}--`)
  return { meta, content: Buffer.from(body.subarray(h2, end)) }
}
function apply(id: string | undefined, meta: Partial<F>, content: Buffer | undefined, add?: string | null, remove?: string | null): F {
  let f = id ? drive.get(id) : undefined
  if (id && !f) throw Object.assign(new Error('nf'), { nf: true })
  if (!f) {
    if (meta.parents?.some((p) => p !== 'root' && !drive.has(p))) throw Object.assign(new Error('nf'), { nf: true })
    f = { id: `d${++n}`, name: meta.name ?? 'x', mimeType: meta.mimeType ?? 'application/octet-stream', parents: meta.parents ?? ['root'], ...(meta.appProperties ? { appProperties: meta.appProperties } : {}) }
    drive.set(f.id, f)
  }
  if (id && meta.name) f.name = meta.name
  if (remove) f.parents = f.parents.filter((p) => !remove.split(',').includes(p))
  if (add) f.parents = [...f.parents, add]
  if (content) { f.content = content; uploads.push({ name: f.name, id: f.id }) }
  return f
}
const body = (init?: RequestInit) => (init?.body instanceof Uint8Array ? Buffer.from(init.body) : Buffer.from(typeof init?.body === 'string' ? init.body : ''))

async function fakeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input))
  const method = init?.method ?? 'GET'
  const hdr = (init?.headers ?? {}) as Record<string, string>
  if (url.pathname === '/token') return json({ access_token: 'acc', expires_in: 3600 })
  const raw = body(init)
  const nameOf = () => { try { return hdr['content-type']?.startsWith('multipart') ? parseMultipart(raw, hdr['content-type']).meta.name ?? drive.get(url.pathname.split('/').pop()!)?.name : drive.get(url.pathname.split('/').pop()!)?.name } catch { return undefined } }
  const hit = inject?.({ method, url, name: nameOf() })
  if (hit) return hit
  try {
    if (url.host === 'upload.fake') {
      const s = sessions.get(url.pathname)!
      return json(out(apply(s.id, s.meta, raw, s.add, s.remove)))
    }
    const up = url.pathname.startsWith('/upload/drive/v3/files')
    const id = /\/files\/([^/]+)$/.exec(url.pathname)?.[1]
    const add = url.searchParams.get('addParents'), remove = url.searchParams.get('removeParents')
    if (up) {
      if (url.searchParams.get('uploadType') === 'resumable') {
        const loc = `/s${++n}`
        sessions.set(loc, { id, meta: JSON.parse(raw.toString('utf8')), add: add ?? undefined, remove: remove ?? undefined })
        return json({}, 200, { location: `https://upload.fake${loc}` })
      }
      const p = parseMultipart(raw, hdr['content-type']!)
      return json(out(apply(id, p.meta, p.content, add, remove)))
    }
    if (method === 'POST') return json(out(apply(undefined, JSON.parse(raw.toString('utf8')), undefined)))
    if (method === 'PATCH') return json(out(apply(id, JSON.parse(raw.toString('utf8') || '{}'), undefined, add, remove)))
    if (id) {
      const f = drive.get(id)
      if (!f) return json({ error: { message: 'File not found' } }, 404)
      return url.searchParams.get('alt') === 'media' ? new Response(new Uint8Array(f.content ?? Buffer.alloc(0))) : json(out(f))
    }
    const q = url.searchParams.get('q') ?? ''
    const prop = /appProperties has \{ key='([^']+)' and value='([^']+)' \}/.exec(q)
    const parent = /'([^']+)' in parents/.exec(q)?.[1]
    return json({ files: [...drive.values()].filter((f) => !f.trashed && (!prop || f.appProperties?.[prop[1]!] === prop[2]) && (!parent || f.parents.includes(parent))).map(out) })
  } catch (e) {
    if ((e as { nf?: boolean }).nf) return json({ error: { message: 'File not found' } }, 404)
    throw e
  }
}

beforeEach(() => {
  drive = new Map(); uploads = []; inject = undefined; n = 0; sessions.clear()
  process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'cs'
  net.fetch = fakeFetch
  driveDeps.sleep = async () => {}
})
afterEach(() => { net.fetch = real; Object.assign(driveDeps, realDeps) })

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const full = (f: F): string => { const p = drive.get(f.parents[0]!); return p ? `${full(p)}/${f.name}` : f.name }
/** Path under the "Tabs Backup" root folder. */
const path = (f: F): string => full(f).replace(/^Tabs Backup\//, '')
const byPath = (p: string) => [...drive.values()].find((f) => path(f) === p)
const fileUploads = () => uploads.filter((u) => u.name !== 'manifest.json')

async function setup() {
  const m = makeCtx(new FakeClaude([]))
  const { ctx } = m
  const app = createApp(ctx, 'tok')
  const main = ctx.agents.ensureMain()
  accounts(ctx).put({ id: 'acct1', email: 'me@x.com', color: 'blue', refresh: sealRefresh(ctx, 'r1'), connectedAt: Date.now(), perms: FULL_PERMS, granted: LEGACY_SCOPES })
  const plan = createFile(ctx, main.id, 'notes/plan.md', '# Plan\n\nship it\n', 'owner')
  const csv = createFile(ctx, main.id, 'data.csv', 'a,b\n1,2\n', 'owner')
  const staged = await stageBuffer(ctx.cfg.dataRoot, Buffer.concat([Buffer.from('ID3'), Buffer.from([0, 1, 2, 255, 254])]))
  const song = await storeLibraryUpload(ctx, main.id, 'tune.mp3', staged)
  const now = Date.now()
  const cv = writeVersion(ctx, { id: uid(), agentId: main.id, title: 'Sales / dash', version: 0, html: 'export default function Canvas() { return <div>hi</div> }\n', format: 'tsx', createdAt: now, updatedAt: now }, 'agent')
  ctx.store('canvas_state').put({ id: cv.id, agentId: cv.id, state: { done: [1, 2], note: 'ü' } })
  const crew = createCrew(ctx, { name: 'Research', memberIds: [main.id] })
  const shared = createFile(ctx, crew.id, 'shared/brief.md', 'crew brief', 'owner', undefined, 'crew')
  const call = async (method: string, p: string, b?: object, headers: Record<string, string> = H) => {
    const r = await app.request(`/api/apps/librarybackup${p}`, { method, headers, ...(b ? { body: JSON.stringify(b) } : {}) })
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any }
  }
  const enable = () => call('PUT', '', { enabled: true, accountId: 'acct1' })
  const run = async () => { const r = await call('POST', '/run', {}); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.lastRun }
  return { ...m, app, main, plan, csv, song, cv, crew, shared, call, enable, run }
}

test('off by default; only the owner can turn it on, run or restore; no Bot tool touches it', async () => {
  const s = await setup()
  try {
    const v = (await s.call('GET', '')).json
    assert.equal(v.config.enabled, false)
    assert.equal(v.config.accountId, null)
    assert.deepEqual(plugin.tools, [])
    // No tool of any plugin is about backups (so none can enable it or change the account).
    const tools = s.ctx.plugins.list().flatMap((m) => m.tools.map((t) => t.name))
    assert.ok(tools.length > 10)
    assert.deepEqual(tools.filter((t) => /backup/i.test(t)), [])
    // library_export (files plugin) copies Library files to a temp folder on a computer, gated as host_write: it is not the backup, so it is the one named exception to the librar* match.
    assert.deepEqual(tools.filter((t) => /librar/i.test(t) && t !== 'library_export'), [])
    assert.ok(!plugin.tools.some((t) => t.name === 'library_export'), 'the backup plugin has no tools of its own')
    const { deviceToken } = mintTestDevice(s.ctx, 'd1', 'Phone', 'ios')
    const dev = { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' }
    assert.equal((await s.call('PUT', '', { enabled: true, accountId: 'acct1' }, dev)).status, 403)
    assert.equal((await s.call('POST', '/run', {}, dev)).status, 403)
    assert.equal((await s.call('POST', '/restore', { scope: `bot:${s.main.id}` }, dev)).status, 403)
    assert.equal((await s.call('GET', '')).json.config.enabled, false)
    // Nothing runs on the schedule while it is off.
    await tick(s.ctx)
    assert.equal(drive.size, 0)
    assert.equal((await s.call('POST', '/run', {})).status, 400)
    // Turning it on needs a connected account that may write to Drive.
    assert.equal((await s.call('PUT', '', { enabled: true })).status, 400)
    accounts(s.ctx).put({ ...accounts(s.ctx).get('acct1')!, granted: ['openid', 'https://www.googleapis.com/auth/drive.readonly'] })
    assert.match((await s.call('PUT', '', { enabled: true, accountId: 'acct1' })).json.error, /write access to Drive/)
  } finally { s.cleanup() }
})

test('first backup uploads everything with the Drive layout and a manifest per Bot', async () => {
  const s = await setup()
  try {
    assert.equal((await s.enable()).status, 200)
    const r = await s.run()
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(r.uploaded, 5) // plan, csv, mp3, canvas, crew brief
    assert.equal(r.failed, 0)
    const root = [...drive.values()].find((f) => f.name === 'Tabs Backup')!
    assert.deepEqual(root.parents, ['root'])
    const bot = s.main.name
    const tsx = `${bot}/_canvases/Sales - dash (${s.cv.id}).tsx`
    for (const p of [`${bot}/notes/plan.md`, `${bot}/data.csv`, `${bot}/tune.mp3`, tsx, `${bot}/_canvases/Sales - dash (${s.cv.id}).canvas.json`, `${bot}/manifest.json`, 'Crew - Research/shared/brief.md', 'Crew - Research/manifest.json']) assert.ok(byPath(p), `missing ${p}; have ${[...drive.values()].map(path).join(', ')}`)
    assert.equal(byPath(`${bot}/notes/plan.md`)!.content!.toString(), '# Plan\n\nship it\n')
    assert.equal(byPath(tsx)!.content!.toString(), s.cv.html)
    const side = JSON.parse(byPath(`${bot}/_canvases/Sales - dash (${s.cv.id}).canvas.json`)!.content!.toString())
    assert.deepEqual({ id: side.id, title: side.title, format: side.format, state: side.state }, { id: s.cv.id, title: 'Sales / dash', format: 'tsx', state: { done: [1, 2], note: 'ü' } })
    const m = JSON.parse(byPath(`${bot}/manifest.json`)!.content!.toString())
    const e = m.items[s.plan.id]
    assert.equal(e.path, 'notes/plan.md')
    assert.equal(e.hash, sha256(Buffer.from('# Plan\n\nship it\n')))
    assert.equal(e.size, 16)
    assert.equal(typeof e.modified, 'number')
    assert.equal(e.driveId, byPath(`${bot}/notes/plan.md`)!.id)
    assert.equal(m.items[s.song.id].blob, true)
    const st = (await s.call('GET', '')).json
    assert.equal(st.lastRun.uploaded, 5)
    assert.equal(s.ctx.audit.list({ kinds: ['library_backup_run'] }).length, 1)
  } finally { s.cleanup() }
})

test('a re-run with no changes uploads nothing; editing one file uploads exactly that one', async () => {
  const s = await setup()
  try {
    await s.enable()
    await s.run()
    uploads = []
    const again = await s.run()
    assert.equal(again.uploaded, 0)
    assert.equal(again.skipped, 5)
    assert.deepEqual(uploads, [])
    writeFile(s.ctx, { ...files(s.ctx).get(s.plan.id)!, text: '# Plan\n\nship it today\n' }, 'owner')
    const one = await s.run()
    assert.equal(one.uploaded, 1)
    assert.deepEqual(fileUploads().map((u) => u.name), ['plan.md'])
    assert.equal(byPath(`${s.main.name}/notes/plan.md`)!.content!.toString(), '# Plan\n\nship it today\n')
    assert.equal([...drive.values()].filter((f) => f.name === 'plan.md').length, 1) // updated in place, not a second copy
  } finally { s.cleanup() }
})

test('a deleted or trashed item moves to _removed in Drive, never deleted', async () => {
  const s = await setup()
  try {
    await s.enable()
    await s.run()
    const before = byPath(`${s.main.name}/data.csv`)!
    deleteFile(s.ctx, s.csv.id)
    const sideId = byPath(`${s.main.name}/_canvases/Sales - dash (${s.cv.id}).canvas.json`)!.id
    deleteCanvas(s.ctx, s.cv.id)
    uploads = []
    const r = await s.run()
    assert.equal(r.removed, 2)
    assert.deepEqual(fileUploads(), [])
    assert.equal(path(drive.get(before.id)!), `${s.main.name}/_removed/data.csv`)
    assert.equal(path(drive.get(sideId)!), `${s.main.name}/_removed/Sales - dash (${s.cv.id}).canvas.json`)
    const m = JSON.parse(byPath(`${s.main.name}/manifest.json`)!.content!.toString())
    assert.equal(m.items[s.csv.id], undefined)
    assert.equal(m.removed.some((x: { id: string }) => x.id === s.csv.id), true)
  } finally { s.cleanup() }
})

test('canvas round trip: backup, delete, restore from Drive alone gives identical source, title and state', async () => {
  const s = await setup()
  try {
    await s.enable()
    await s.run()
    const sideBefore = sidecarOf(s.ctx, s.cv)
    const html = s.cv.html
    deleteCanvas(s.ctx, s.cv.id)
    assert.equal(canvases(s.ctx).get(s.cv.id), undefined)
    // A new install: no local manifests, only what Drive holds.
    for (const row of s.ctx.store<{ id: string }>('library_backup').list()) if (row.id.startsWith('m:')) s.ctx.store('library_backup').del(row.id)
    const remote = (await s.call('GET', '/remote')).json
    const mine = remote.find((x: { scope: string }) => x.scope === `bot:${s.main.id}`)
    assert.ok(mine.items.some((i: { id: string }) => i.id === s.cv.id))
    const r = await s.call('POST', '/restore', { scope: `bot:${s.main.id}`, itemId: s.cv.id })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.restored, 1)
    const back = canvases(s.ctx).get(s.cv.id)!
    assert.equal(back.html, html)
    assert.equal(Buffer.compare(Buffer.from(back.html), Buffer.from(html)), 0)
    assert.equal(back.title, 'Sales / dash')
    assert.equal(back.format, 'tsx')
    assert.deepEqual(s.ctx.store<{ id: string; state: unknown }>('canvas_state').get(s.cv.id)!.state, { done: [1, 2], note: 'ü' })
    assert.equal(Buffer.compare(sidecarOf(s.ctx, back), sideBefore), 0)
    // The restored canvas matches the backup, so the next run uploads nothing.
    uploads = []
    assert.equal((await s.run()).uploaded, 0)
    assert.deepEqual(fileUploads(), [])
  } finally { s.cleanup() }
})

test('restore never overwrites a newer local edit: the backup lands as a suffixed copy', async () => {
  const s = await setup()
  try {
    await s.enable()
    await s.run()
    await new Promise((r) => setTimeout(r, 5))
    writeFile(s.ctx, { ...files(s.ctx).get(s.plan.id)!, text: 'newer local text\n' }, 'owner')
    const r = await s.call('POST', '/restore', { scope: `bot:${s.main.id}`, itemId: s.plan.id })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.copies, 1)
    assert.equal(files(s.ctx).get(s.plan.id)!.text, 'newer local text\n')
    const copy = files(s.ctx).byPath({ id: s.main.id, shared: false }, 'notes/plan (restored).md')!
    assert.equal(copy.text, '# Plan\n\nship it\n')
    // Whole-Library restore: unchanged items are left alone, a deleted file comes back with its id, the binary is byte-identical.
    deleteFile(s.ctx, s.csv.id)
    const songBytes = fileBytes(s.ctx, files(s.ctx).get(s.song.id)!)!
    deleteFile(s.ctx, s.song.id)
    const all = await s.call('POST', '/restore', { scope: `bot:${s.main.id}` })
    assert.equal(all.status, 200, JSON.stringify(all.json))
    assert.equal(all.json.failed, 0, JSON.stringify(all.json))
    assert.ok(all.json.unchanged >= 2)
    assert.equal(files(s.ctx).byPath({ id: s.main.id, shared: false }, 'data.csv')!.text, 'a,b\n1,2\n')
    const song = files(s.ctx).byPath({ id: s.main.id, shared: false }, 'tune.mp3')!
    assert.equal(Buffer.compare(fileBytes(s.ctx, song)!, songBytes), 0)
    // Crew files restore into the crew.
    const crewR = await s.call('POST', '/restore', { scope: `crew:${s.crew.id}` })
    assert.equal(crewR.json.unchanged, 1)
    assert.equal(s.ctx.audit.list({ kinds: ['library_backup_restore'] }).length, 3)
  } finally { s.cleanup() }
})

test('partial failure: one file fails after retries, the rest upload, the manifest stays consistent, the next run resumes', async () => {
  const s = await setup()
  try {
    await s.enable()
    let tries = 0
    inject = ({ method, name }) => (method !== 'GET' && name === 'data.csv' ? (tries++, json({ error: { message: 'backend' } }, 503)) : undefined)
    const r = await s.run()
    assert.equal(r.ok, false)
    assert.equal(r.failed, 1)
    assert.equal(r.uploaded, 4)
    assert.equal(tries, driveDeps.tries) // retried with backoff before giving up
    assert.match((await s.call('GET', '')).json.lastRun.error, /data\.csv/)
    const m = JSON.parse(byPath(`${s.main.name}/manifest.json`)!.content!.toString())
    assert.equal(m.items[s.csv.id], undefined)
    assert.ok(m.items[s.plan.id])
    inject = undefined
    uploads = []
    const next = await s.run()
    assert.equal(next.ok, true)
    assert.equal(next.uploaded, 1)
    assert.deepEqual(fileUploads().map((u) => u.name), ['data.csv'])
    // A rate limit that clears is retried, not failed.
    writeFile(s.ctx, { ...files(s.ctx).get(s.plan.id)!, text: 'v3\n' }, 'owner')
    let limited = 2
    inject = ({ method, name }) => (method !== 'GET' && name === 'plan.md' && limited-- > 0 ? json({ error: { message: 'slow down', errors: [{ reason: 'userRateLimitExceeded' }] } }, 403) : undefined)
    const rl = await s.run()
    assert.equal(rl.ok, true, JSON.stringify(rl))
    assert.equal(rl.uploaded, 1)
    // Sign-in trouble stops the run without touching the manifest.
    writeFile(s.ctx, { ...files(s.ctx).get(s.plan.id)!, text: 'v4\n' }, 'owner')
    inject = ({ method }) => (method !== 'GET' ? json({ error: { message: 'Insufficient Permission', errors: [{ reason: 'insufficientPermissions' }] } }, 403) : undefined)
    const denied = await s.run()
    assert.equal(denied.ok, false)
    assert.match(denied.error, /403/)
    inject = undefined
    assert.equal((await s.run()).uploaded, 1)
  } finally { s.cleanup() }
})

test('big files go up through a resumable upload; moved files move in Drive; the schedule runs when due', async () => {
  const s = await setup()
  try {
    driveDeps.multipartMax = 10
    await s.enable()
    const r = await s.run()
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(byPath(`${s.main.name}/notes/plan.md`)!.content!.toString(), '# Plan\n\nship it\n')
    files(s.ctx).move(s.plan.id, 'archive/plan.md')
    uploads = []
    const mv = await s.run()
    assert.equal(mv.uploaded, 1)
    assert.deepEqual(fileUploads(), []) // same bytes: moved and renamed, not uploaded again
    assert.ok(byPath(`${s.main.name}/archive/plan.md`))
    // Schedule: due right after a successful run is never; a day on it runs.
    uploads = []
    await tick(s.ctx, undefined, Date.now())
    assert.deepEqual(uploads, [])
    const lastAt = (await s.call('GET', '')).json.lastRun.startedAt
    await tick(s.ctx, undefined, Date.now() + 86_400_000 + 1000)
    assert.ok((await s.call('GET', '')).json.lastRun.startedAt > lastAt)
  } finally { s.cleanup() }
})
