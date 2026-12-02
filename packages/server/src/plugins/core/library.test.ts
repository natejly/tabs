import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile, LibraryItem, LibraryPage } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { mergeLibrary } from '../../library.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import { storeDelivered } from '../files/deliver.js'
import { autoSavePlan, autoSaveTurn } from '../files/library.js'
import { createFile, files } from '../files/tools.js'
import { backfillCreated, recordCreated, DOC_MIME, SHEET_MIME } from '../google/created.js'
import { kvSet } from '../../db.js'
import { diskFiles } from '../files/disk.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
function setup() {
  const m = makeCtx(new FakeClaude([]))
  const main = m.ctx.agents.ensureMain()
  const app = createApp(m.ctx, 'tok')
  const lib = async (qs = '') => (await (await app.request(`/api/library${qs}`, { headers: H })).json()) as LibraryPage
  return { ...m, main, app, lib, t: targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId }) }
}
const turn = (sources: string[] = []) => ({ quiet: false, tainted: !!sources.length, sources: new Set(sources), source: 'user' as const })

test('library hook: items from files, docs, canvases and Google merge newest first; filters and search work', async () => {
  const s = setup()
  try {
    const a = s.main.id
    createFile(s.ctx, a, 'plan.md', '# Plan\nbuy oranges', 'owner')
    createFile(s.ctx, a, 'notes.md', 'bot wrote zebra stripes', 'agent')
    await storeDelivered(s.ctx, a, 'tool.py', Buffer.from('print(1)'))
    await storeDelivered(s.ctx, a, 'chart.png', Buffer.from('\x89PNG\r\n\x1a\nxxxx'))
    s.ctx.store('documents').put({ id: 'd1', title: 'Quarterly report', format: 'markdown', content: 'revenue grew', createdAt: 1, updatedAt: 5 })
    s.ctx.store('canvases').put({ id: 'c1', agentId: a, title: 'Dash', version: 1, html: '<p>x</p>', createdAt: 1, updatedAt: 6 })
    recordCreated(s.ctx, a, { id: 'g1', title: 'Budget', mime: SHEET_MIME, url: 'https://docs.google.com/spreadsheets/d/g1/edit', action: 'created' })
    const all = (await s.lib()).items
    assert.deepEqual(new Set(all.map((i) => i.kind)), new Set(['file', 'code', 'doc', 'canvas', 'google', 'file']))
    assert.ok(all.every((_, k) => k === 0 || all[k - 1]!.updatedAt >= all[k]!.updatedAt))
    const by = (t: string) => all.find((i) => i.title === t) as LibraryItem
    assert.equal(by('plan.md').author, 'owner')
    assert.equal(by('notes.md').author, 'bot')
    assert.equal(by('tool.py').kind, 'code'); assert.equal(by('tool.py').delivered, true)
    assert.equal(by('Budget').external?.provider, 'google')
    assert.equal(by('Dash').open?.type, 'canvas')
    assert.deepEqual((await s.lib('?kind=google')).items.map((i) => i.title), ['Budget'])
    assert.ok((await s.lib('?author=owner')).items.every((i) => i.author === 'owner'))
    assert.ok((await s.lib(`?agentId=${a}`)).items.every((i) => i.agentId === a)) // docs have no Bot
    assert.deepEqual((await s.lib('?q=zebra')).items.map((i) => i.title), ['notes.md']) // text search
    assert.deepEqual((await s.lib('?q=revenue')).items.map((i) => i.title), ['Quarterly report'])
    const page = await s.lib('?limit=2&offset=1')
    assert.equal(page.items.length, 2); assert.equal(page.total, all.length)
    assert.ok(!('text' in page.items[0]!))
    assert.equal((await s.app.request('/api/library', { headers: {} })).status, 401)
  } finally { s.cleanup() }
})
test('library: per-category counts follow the Bot and search scope; category filters the page, not the counts', async () => {
  const s = setup()
  try {
    const a = s.main.id
    createFile(s.ctx, a, 'plan.md', '# Plan\nbuy oranges', 'owner')
    createFile(s.ctx, a, 'oranges.csv', 'a,b', 'owner')
    await storeDelivered(s.ctx, a, 'tool.py', Buffer.from('print(1)'))
    await storeDelivered(s.ctx, a, 'chart.png', Buffer.from('\x89PNG\r\n\x1a\nxxxx'))
    s.ctx.store('documents').put({ id: 'd1', title: 'Quarterly report', format: 'markdown', content: 'revenue', createdAt: 1, updatedAt: 5 })
    const all = await s.lib()
    assert.deepEqual(all.counts, { all: 5, images: 1, documents: 2, code: 1, spreadsheets: 1, media: 0, other: 0 })
    const docs = await s.lib('?category=documents')
    assert.deepEqual(docs.items.map((i) => i.title).sort(), ['Quarterly report', 'plan.md'])
    assert.equal(docs.total, 2); assert.equal(docs.counts!.all, 5) // chips keep their counts while one is selected
    assert.equal((await s.lib('?category=nope')).total, 5) // unknown category = no filter
    const q = await s.lib('?q=oranges')
    assert.deepEqual(q.counts, { all: 2, images: 0, documents: 1, code: 0, spreadsheets: 1, media: 0, other: 0 })
    assert.equal((await s.lib(`?agentId=${a}`)).counts!.all, 4) // the doc has no Bot
    assert.equal((await s.lib('?agentId=nobody')).total, 0)
  } finally { s.cleanup() }
})
test('library: items whose Bot was deleted are counted and filterable with deleted=1', () => {
  const s = setup()
  try {
    createFile(s.ctx, s.main.id, 'live.md', 'x', 'owner')
    s.ctx.store('canvases').put({ id: 'c9', agentId: 'ghost', title: 'Orphan', version: 1, html: '<p>x</p>', createdAt: 1, updatedAt: 6 })
    const page = mergeLibrary(s.ctx, { deleted: true })
    assert.deepEqual(page.items.map((i) => i.title), ['Orphan'])
    assert.equal(page.deleted, 1)
    assert.equal(mergeLibrary(s.ctx, {}).deleted, 1)
    assert.equal(mergeLibrary(s.ctx, { agentId: s.main.id }).deleted, 1) // the group's count ignores the Bot filter
  } finally { s.cleanup() }
})
test('library: a legacy file row (no author) is inferred; a sourced file never exposes its text to search', async () => {
  const s = setup()
  try {
    const f = createFile(s.ctx, s.main.id, 'old.md', 'secret needle', 'agent', 'web')
    diskFiles(s.ctx).put({ ...files(s.ctx).get(f.id)!, author: undefined })
    const hit = (await s.lib()).items.find((i) => i.title === 'old.md')!
    assert.equal(hit.author, 'bot')
    assert.equal((await s.lib('?q=needle')).items.length, 0)
  } finally { s.cleanup() }
})

test('google_created: recorded once per file id, an edit moves updatedAt and keeps the title; back-fill reads past tool cards and is idempotent', () => {
  const s = setup()
  try {
    recordCreated(s.ctx, s.main.id, { id: 'x1', title: 'Spec', mime: DOC_MIME, action: 'created', at: 100 })
    recordCreated(s.ctx, s.main.id, { id: 'x1', mime: DOC_MIME, action: 'edited', at: 200 })
    const row = s.ctx.store<any>('google_created').get('x1')
    assert.deepEqual([row.title, row.createdAt, row.updatedAt, row.action, row.url], ['Spec', 100, 200, 'created', 'https://docs.google.com/document/d/x1/edit'])
    const tool = (name: string, output: string, status = 'done') =>
      s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'tool_call', toolUseId: name + output, name, input: { title: 'T' }, status, output, startedAt: 1 } as never)
    tool('docs_create', JSON.stringify({ id: 'old1', title: 'Old doc', url: 'https://docs.google.com/document/d/old1/edit' }))
    tool('sheets_create', JSON.stringify({ id: 'old2', url: 'https://evil.example/x' }))
    tool('docs_create', JSON.stringify({ id: 'bad' }), 'error')
    tool('docs_create', 'not json')
    backfillCreated(s.ctx)
    backfillCreated(s.ctx)
    const ids = s.ctx.store<any>('google_created').list().map((g) => g.id).sort()
    assert.deepEqual(ids, ['old1', 'old2', 'x1'])
    assert.equal(s.ctx.store<any>('google_created').get('old2').url, 'https://docs.google.com/spreadsheets/d/old2/edit') // a foreign link is not kept
    kvSet(s.ctx.db, 'google.created.backfilled', '')
    backfillCreated(s.ctx)
    assert.equal(s.ctx.store('google_created').list().length, 3)
  } finally { s.cleanup() }
})

test('Save to Library from chat: md, code with the right extension, csv; made by the Bot; name clashes get a stamp', async () => {
  const s = setup()
  try {
    const save = async (b: object) => (await s.app.request('/api/library/save', { method: 'POST', headers: H, body: JSON.stringify({ agentId: s.main.id, ...b }) })).json() as Promise<BotFile>
    const md = await save({ text: '# Trip plan\n\nday one' })
    assert.equal(md.name, 'Trip plan.md'); assert.equal(md.kind, 'md'); assert.equal(md.author, 'bot')
    const code = await save({ text: 'print(1)', format: 'code', lang: 'python' })
    assert.equal(code.name, 'Code.py'); assert.equal(code.kind, 'txt')
    assert.equal((await save({ text: 'a,b\n1,2', format: 'csv' })).name, 'Table.csv')
    assert.match((await save({ text: '# Trip plan\n\nagain' })).name, /^Trip plan \d{4}-\d\d-\d\d \d\d:\d\d\.md$/)
    assert.equal((await save({ text: 'x', format: 'code', lang: 'klingon' })).name.endsWith('.txt'), true)
    assert.equal((await s.app.request('/api/library/save', { method: 'POST', headers: H, body: JSON.stringify({ agentId: 'nope', text: 'x' }) })).status, 404)
    assert.equal((await s.lib('?author=bot')).items.filter((i) => i.title.startsWith('Trip plan')).length, 2)
  } finally { s.cleanup() }
})

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')
test('auto-save heuristic: long structured documents and whole code files only', () => {
  assert.equal(autoSavePlan('Sure, here you go. ' + words(50)), undefined)
  assert.equal(autoSavePlan(`# A\n${words(2000)}`), undefined) // one heading is not a document
  assert.equal(autoSavePlan(`## Plan\n${words(700)}\n## Costs\n${words(700)}`), undefined) // 1,400 words: under the bar
  const doc = autoSavePlan(`# Market study: 2026!\n${words(900)}\n## Risks\n${words(900)}`)
  assert.equal(doc?.name, 'Market study 2026.md')
  const lines = Array.from({ length: 90 }, (_, i) => `x${i} = ${i}`).join('\n')
  assert.deepEqual(autoSavePlan('```python\n' + lines + '\n```'), { name: 'python-file.py', text: lines })
  assert.equal(autoSavePlan('Here:\n```python\n' + lines + '\n```\n' + words(900)), undefined) // code is a minor part of the reply
  assert.equal(autoSavePlan('```python\n' + lines.split('\n').slice(0, 40).join('\n') + '\n```'), undefined) // too short
  assert.equal(autoSavePlan('```js\n' + lines + '\n```\n```js\n' + lines + '\n```'), undefined) // two blocks
})
test('auto-save turnEnd: saves with the Auto-saved flag and the turn taint; the setting turns it off; quiet turns are skipped', async () => {
  const s = setup()
  try {
    const reply = `# Study\n${words(900)}\n## Part 2\n${words(900)}`
    await autoSaveTurn(s.ctx, s.t, turn(['web']), reply)
    const f = files(s.ctx).list(s.main.id)[0]!
    assert.deepEqual([f.name, f.autoSaved, f.source, f.author], ['Study.md', true, 'web', 'bot'])
    assert.equal((await s.lib()).items[0]!.autoSaved, true)
    assert.equal((await s.app.request('/api/library/settings', { method: 'PUT', headers: H, body: JSON.stringify({ autoSave: false }) })).status, 200)
    assert.deepEqual(await (await s.app.request('/api/library/settings', { headers: H })).json(), { autoSave: false })
    await autoSaveTurn(s.ctx, s.t, turn(), reply.replace('Study', 'Other'))
    await s.app.request('/api/library/settings', { method: 'PUT', headers: H, body: JSON.stringify({ autoSave: true }) })
    await autoSaveTurn(s.ctx, s.t, { ...turn(), quiet: true }, reply.replace('Study', 'Quiet'))
    assert.equal(files(s.ctx).list(s.main.id).length, 1)
  } finally { s.cleanup() }
})
