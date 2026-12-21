// QF-I (memory-usage-06, -09): the Summaries route and the import/restore paths.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { mem, OWNER } from '../optmem/optmem.js'

const jl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n')
const searchable = async (ctx: Parameters<typeof mem>[0], q: string, owner: string) => (await ctx.slots.get('retrieval').search(q, { owners: [owner], kinds: ['memory'], k: 5 })).length

test('06: GET /api/memories/tree returns {tree} for a Bot and for shared memory, and is owner-only', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    mem(ctx).putNode(a, 0, 2, 'own summary')
    mem(ctx).putNode(OWNER, 0, 2, 'shared summary')
    const app = createApp(ctx, ensureToken(root)), h = { authorization: `Bearer ${ensureToken(root)}` }
    const own = (await (await app.request(`/api/memories/tree?agentId=${a}`, { headers: h })).json()) as { tree: { lo: number; hi: number; text: string }[] }
    assert.deepEqual(own.tree, [{ lo: 0, hi: 2, text: 'own summary' }])
    const shared = (await (await app.request('/api/memories/tree?scope=owner', { headers: h })).json()) as { tree: unknown[] }
    assert.deepEqual(shared.tree, [{ lo: 0, hi: 2, text: 'shared summary' }])
    assert.equal((await app.request(`/api/memories/tree?agentId=${a}`)).status, 401)
    assert.deepEqual(await (await app.request('/api/memories', { headers: h })).json().then((b) => Array.isArray(b)), true) // the list route stays a bare array
  } finally { cleanup() }
})

test('09: an import with a bad line writes nothing and names the line by its place in the file', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    const app = createApp(ctx, ensureToken(root)), h = { authorization: `Bearer ${ensureToken(root)}`, 'content-type': 'application/json' }
    const body = jl([{ scope: 'bot', agentId: a, text: 'fine one', createdAt: 1 }, { scope: 'bot', agentId: a, text: 'fine two', createdAt: 2 }, { scope: 'bot', agentId: a, text: 'two\nlines', createdAt: 3 }, { scope: 'bot', agentId: a, text: 'fine four', createdAt: 4 }])
    const res = await app.request('/api/memories/import', { method: 'POST', headers: h, body })
    assert.equal(res.status, 400)
    assert.match(((await res.json()) as { error: string }).error, /Line 3/)
    assert.equal(mem(ctx).len(a), 0, 'nothing written')
    // The file position counts, not the position among non-blank lines, and the sort does not renumber it.
    const body2 = jl([{ scope: 'bot', agentId: a, text: 'late', createdAt: 9 }, { scope: 'bot', agentId: a, text: 'x'.repeat(300), createdAt: 1 }])
    const res2 = await app.request('/api/memories/import', { method: 'POST', headers: h, body: body2 })
    assert.equal(res2.status, 400)
    assert.match(((await res2.json()) as { error: string }).error, /Line 2/)
    assert.equal(mem(ctx).len(a), 0)
    const unknown = await app.request('/api/memories/import', { method: 'POST', headers: h, body: jl([{ scope: 'bot', agentId: 'nobody', text: 'orphan', createdAt: 1 }]) })
    assert.equal(unknown.status, 400)
    assert.match(((await unknown.json()) as { error: string }).error, /Line 1.*Bot/)
  } finally { cleanup() }
})

test('09: importing the same file twice stores each line once, and imported lines are searchable at once', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    const app = createApp(ctx, ensureToken(root)), h = { authorization: `Bearer ${ensureToken(root)}`, 'content-type': 'application/json' }
    const body = jl([{ scope: 'bot', agentId: a, text: 'quokkas live on Rottnest island', createdAt: 1 }, { scope: 'owner', agentId: a, text: 'the owner collects zebra stamps', createdAt: 2 }])
    const first = (await (await app.request('/api/memories/import', { method: 'POST', headers: h, body })).json()) as { imported: number; skipped: number }
    assert.deepEqual([first.imported, first.skipped], [2, 0])
    assert.equal(await searchable(ctx, 'quokkas Rottnest', a), 1)
    assert.equal(await searchable(ctx, 'zebra stamps', 'owner'), 1)
    const second = (await (await app.request('/api/memories/import', { method: 'POST', headers: h, body })).json()) as { imported: number; skipped: number }
    assert.deepEqual([second.imported, second.skipped], [0, 2])
    assert.equal(mem(ctx).len(a), 1)
    assert.equal(mem(ctx).len(OWNER), 1)
  } finally { cleanup() }
})

test('09: a clean line and an untrusted line with the same text are both imported, in either order and across imports', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    const app = createApp(ctx, ensureToken(root)), h = { authorization: `Bearer ${ensureToken(root)}`, 'content-type': 'application/json' }
    const post = async (rows: object[]) => (await (await app.request('/api/memories/import', { method: 'POST', headers: h, body: jl(rows) })).json()) as { imported: number; skipped: number }
    const clean = (text: string, createdAt: number) => ({ scope: 'bot', agentId: a, text, createdAt })
    const dirty = (text: string, createdAt: number) => ({ scope: 'bot', agentId: a, text, createdAt, source: 'web' })
    assert.deepEqual(await post([clean('ocelots nap in the canopy', 1), dirty('ocelots nap in the canopy', 2)]), { imported: 2, skipped: 0 })
    assert.deepEqual(await post([dirty('tapirs swim at dawn', 1), clean('tapirs swim at dawn', 2)]), { imported: 2, skipped: 0 })
    assert.deepEqual(await post([dirty('lemurs hop sideways', 1)]), { imported: 1, skipped: 0 })
    assert.deepEqual(await post([clean('lemurs hop sideways', 1)]), { imported: 1, skipped: 0 }, 'across two imports')
    assert.deepEqual(await post([clean('ocelots nap in the canopy', 1), dirty('ocelots nap in the canopy', 2)]), { imported: 0, skipped: 2 })
  } finally { cleanup() }
})

test('09: a restored line is searchable at once', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    const app = createApp(ctx, ensureToken(root)), h = { authorization: `Bearer ${ensureToken(root)}`, 'content-type': 'application/json' }
    await app.request('/api/memories', { method: 'POST', headers: h, body: JSON.stringify({ agentId: a, text: 'narwhals sing at midnight' }) })
    const id = (await ctx.slots.get('memory').list({ agentId: a }))[0]!.id
    const del = (await (await app.request(`/api/memories/${id}`, { method: 'DELETE', headers: h })).json()) as { undo: string }
    assert.equal(await searchable(ctx, 'narwhals midnight', a), 0)
    assert.equal((await app.request('/api/memories/restore', { method: 'POST', headers: h, body: JSON.stringify({ token: del.undo }) })).status, 201)
    assert.equal(await searchable(ctx, 'narwhals midnight', a), 1)
  } finally { cleanup() }
})
