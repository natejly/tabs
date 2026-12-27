import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { BotFile, RequestFrame, ResponseFrame } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { docx, pptx } from '../../uploads/fixtures/make-fixtures.js'
import { createFile } from './tools.js'
import { disk } from '../../uploads/blobs.js'
import { diskFiles } from './disk.js'
import { libraryExport } from './export.js'
import { filesDir } from './paths.js'

const A = { authorization: 'Bearer tok' }
const NAME = 'Econ Memo Final Draft.docx'
const DOCX = docx()

async function seed(ctx: Ctx, agentId: string, name = NAME, bytes: Buffer = DOCX): Promise<BotFile> {
  const f = new FormData()
  f.set('agentId', agentId)
  f.set('file', new File([new Uint8Array(bytes)], name))
  const r = await createApp(ctx, 'tok').request('/api/files/upload', { method: 'POST', headers: A, body: f })
  assert.equal(r.status, 200)
  return (await r.json()) as BotFile
}
const toolCtx = (ctx: Ctx, agentId: string, extra: Partial<ToolCtx> = {}): ToolCtx => ({
  ctx, t: { agent: ctx.agents.get(agentId)!, tAgentId: agentId, tSessionId: 's', mSessionId: 's' }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {},
  turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, ...extra,
}) as unknown as ToolCtx
const run = (ctx: Ctx, agentId: string, input: Record<string, unknown>, extra?: Partial<ToolCtx>) => libraryExport.run(input, toolCtx(ctx, agentId, extra))
const withCtx = async (fn: (x: { ctx: Ctx; a: string; root: string }) => Promise<void>) => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try { await fn({ ctx, a: ctx.agents.ensureMain().id, root }) } finally { cleanup() }
}
const pathsOf = (out: string) => out.split('\n').filter((l) => l.startsWith('/')).map((l) => l.replace(/ \([\d.]+ [KM]?B, from ".*$/, ''))
const rmDirOf = (out: string) => fs.rmSync(path.dirname(pathsOf(out)[0]!), { recursive: true, force: true })

test('library_export: copies the stored bytes under the original name into a fresh tabs-export-<rand> folder in the temp dir', () => withCtx(async ({ ctx, a }) => {
  const f = await seed(ctx, a)
  const out = await run(ctx, a, { files: [f.id] })
  const [p] = pathsOf(out)
  try {
    assert.ok(p!.startsWith(path.join(os.tmpdir(), 'tabs-export-')), p)
    assert.equal(path.basename(p!), NAME)
    assert.deepEqual(fs.readFileSync(p!), DOCX)
    assert.ok(!p!.startsWith(ctx.cfg.dataRoot), 'never inside the data root')
    const again = await run(ctx, a, { files: [NAME] }) // by name; a second call is a second folder
    try { assert.notEqual(path.dirname(pathsOf(again)[0]!), path.dirname(p!)) } finally { rmDirOf(again) }
  } finally { rmDirOf(out) }
}))

test('library_export: writes an audit entry', () => withCtx(async ({ ctx, a }) => {
  const f = await seed(ctx, a)
  const seen: { kind: string; data: Record<string, unknown> }[] = []
  const orig = ctx.audit.log.bind(ctx.audit)
  ctx.audit.log = ((kind: string, agentId: string | undefined, data: Record<string, unknown> = {}) => (seen.push({ kind, data }), orig(kind, agentId, data))) as typeof ctx.audit.log
  const out = await run(ctx, a, { files: [f.id] })
  try {
    const e = seen.find((x) => x.kind === 'library_export')!
    assert.equal(e.data.bytes, DOCX.length)
    assert.deepEqual((e.data.files as { name: string }[]).map((x) => x.name), [NAME])
  } finally { rmDirOf(out) }
}))

test('library_export: scoping. Another Bot\'s file is refused by id, path and name', () => withCtx(async ({ ctx, a }) => {
  const other = ctx.agents.create({ name: 'Other', kind: 'bot' } as never)
  const theirs = await seed(ctx, other.id, 'secret plan.docx')
  for (const ref of [theirs.id, 'secret plan.docx', '@crew/secret plan.docx']) await assert.rejects(run(ctx, a, { files: [ref] }), /No Library file|No such file/, ref)
  const mine = await seed(ctx, a)
  const out = await run(ctx, a, { files: [mine.id, mine.id] }) // duplicates collapse
  try { assert.equal(pathsOf(out).length, 1) } finally { rmDirOf(out) }
  await assert.rejects(run(ctx, a, { files: [] }), /files is empty/)
  await assert.rejects(run(ctx, a, { files: Array.from({ length: 21 }, (_, i) => `f${i}`) }), /At most 20/)
}))

test('library_export: a text Library file exports its bytes too, two with one name get distinct names', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'notes/a.md', '# one\n', 'agent')
  createFile(ctx, a, 'other/a.md', '# two\n', 'agent')
  await assert.rejects(run(ctx, a, { files: ['a.md'] }), /matches 2 Library files/)
  const out = await run(ctx, a, { files: ['notes/a.md', 'other/a.md'] })
  try {
    const ps = pathsOf(out)
    assert.deepEqual(ps.map((p) => path.basename(p)), ['a.md', 'a (2).md'])
    assert.deepEqual(ps.map((p) => fs.readFileSync(p, 'utf8')), ['# one\n', '# two\n'])
  } finally { rmDirOf(out) }
}))

test('library_export: a custom dir is refused when it is a protected location, honoured otherwise, and never overwrites unless asked', () => withCtx(async ({ ctx, a, root }) => {
  const f = await seed(ctx, a)
  await assert.rejects(run(ctx, a, { files: [f.id], dir: path.join(ctx.cfg.dataRoot, 'library') }), /Tabs never writes to that location/)
  await assert.rejects(run(ctx, a, { files: [f.id], dir: path.join(os.homedir(), '.ssh') }), /Tabs never writes to that location/)
  await assert.rejects(run(ctx, a, { files: [f.id], dir: 'relative/dir' }), /absolute/)
  await assert.rejects(run(ctx, a, { files: [f.id], dir: `${root}/x/../../etc` }), /\.\./)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-export-dest-'))
  try {
    fs.writeFileSync(path.join(dir, NAME), 'precious')
    const out = await run(ctx, a, { files: [f.id], dir })
    assert.equal(fs.readFileSync(path.join(dir, NAME), 'utf8'), 'precious', 'the existing file is untouched')
    assert.deepEqual(pathsOf(out), [path.join(dir, 'Econ Memo Final Draft (2).docx')])
    await run(ctx, a, { files: [f.id], dir, overwrite: true })
    assert.deepEqual(fs.readFileSync(path.join(dir, NAME)), DOCX)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}))


test('library_export: a file over the old 100 MB limit is copied whole; a full disk is said and leaves nothing', () => withCtx(async ({ ctx, a }) => {
  const dir = filesDir(ctx.cfg.dataRoot, { id: a, shared: false }), size = 100 * 1_048_576 + 1, was = disk.free
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'film.mov'), 'start'); fs.truncateSync(path.join(dir, 'film.mov'), size) // sparse
  diskFiles(ctx).reconcile({ id: a, shared: false })
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-export-big-'))
  try {
    assert.match(await run(ctx, a, { files: ['film.mov'], dir: dest }), /film\.mov \(100\.0 MB/)
    assert.equal(fs.statSync(path.join(dest, 'film.mov')).size, size)
    disk.free = () => 550 * 1_048_576
    await assert.rejects(run(ctx, a, { files: ['film.mov'], dir: dest }), /disk/i)
    await assert.rejects(run(ctx, a, { files: ['film.mov'], dir: dest, overwrite: true }), /disk/i)
    assert.deepEqual(fs.readdirSync(dest).map((n) => [n, fs.statSync(path.join(dest, n)).size]), [['film.mov', size]], 'the copy that was there is untouched')
  } finally { disk.free = was; fs.rmSync(dest, { recursive: true, force: true }) }
}))

test('library_export: a computer target goes through the daemon upload path, into its own root, with the approval carried', () => withCtx(async ({ ctx, a }) => {
  const f = await seed(ctx, a)
  ctx.bridge.hello('m1', { label: 'Mac', localRoot: '/Users/me', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' })
  const frames: RequestFrame[] = []
  ctx.bridge.request = (async (fr: RequestFrame) => {
    frames.push(fr)
    return { type: 'file', requestId: fr.requestId, path: (fr as { path: string }).path } as ResponseFrame
  }) as never
  const out = await run(ctx, a, { files: [f.id], deviceId: 'm1', device: 'Mac' })
  const up = frames.find((x) => x.type === 'upload') as Extract<RequestFrame, { type: 'upload' }>
  assert.match(up.path, /^\/Users\/me\/tabs-tmp\/tabs-export-[0-9a-f]{8}\/Econ Memo Final Draft\.docx$/)
  assert.equal(up.authorizedBy, 'approval')
  assert.deepEqual(Buffer.from(up.contentBase64, 'base64'), DOCX)
  assert.ok(out.includes(up.path) && out.includes('on Mac') && /host_shell/.test(out))
  // the daemon's refusal (a denied folder) reaches the Bot as the reason
  ctx.bridge.request = (async (fr: RequestFrame) => ({ type: 'refused', requestId: fr.requestId, reason: 'Tabs never touches that location' })) as never
  await assert.rejects(run(ctx, a, { files: [f.id], deviceId: 'm1', device: 'Mac', dir: '/Users/me/.boathouse/x', overwrite: true }), /Tabs never touches that location/)
}))

test('library_export: the model cannot pick a device, and its description names the use and the data-folder limit', async () => {
  assert.match(libraryExport.description, /Library file on disk/)
  assert.match(libraryExport.description, /Tabs data folder/)
  assert.equal(libraryExport.description.includes('\n'), false)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    const input = await libraryExport.prepare!({ files: ['x'], deviceId: 'evil', device: 'evil' }, { ctx, t: { agent: ctx.agents.get(a)!, mSessionId: 's' }, turn: toolCtx(ctx, a).turn, signal: new AbortController().signal } as never)
    assert.notEqual(input.deviceId, 'evil')
    assert.equal(typeof libraryExport.surface === 'function' ? libraryExport.surface({}) : libraryExport.surface, 'host_write')
  } finally { cleanup() }
})

// ---- integration: a fake-provider Bot calls the tool through the real loop ----
test('integration: a Bot calls library_export on a seeded docx; the file exists at the returned path with identical bytes', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'library_export', { files: [NAME] })], [text('Exported.')]])
  const { ctx, cleanup } = makeCtx(claude)
  const keep = setInterval(() => {}, 100)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { host_write: 'always-allow' } })
    await seed(ctx, main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'convert my econ memo to a pdf' })
    await ctx.loop.idle(main.id)
    const rows = ctx.tx.page(main.id, undefined, 100, ctx.agents.get(main.id)!.currentSessionId)
    const call = rows.find((e) => e.body.kind === 'tool_call' && e.body.name === 'library_export')
    assert.ok(call, 'the tool was called')
    const output = (call!.body as { output?: string; status: string }).output ?? ''
    assert.equal((call!.body as { status: string }).status, 'done', output)
    const [p] = pathsOf(output)
    assert.ok(p, output)
    assert.ok(p!.includes('tabs-export-'))
    assert.deepEqual(fs.readFileSync(p!), DOCX)
    // the next model turn was told the real path (the returned text is what the Bot sees)
    assert.ok(JSON.stringify(claude.calls.at(-1)!.messages).includes(path.basename(path.dirname(p!))))
    rmDirOf(output)
  } finally { clearInterval(keep); cleanup() }
})
