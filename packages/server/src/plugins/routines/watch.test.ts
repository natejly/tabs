import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { checkWatch, EVERY_MS, LIMITS, meaningfulChange, runWatches, watchesOf, type Deps, type Watch } from './watch.js'

const PAGE = 'Trail runners compared. The Speedgoat held up best over five hundred miles of rock. The Cascadia wore through its mesh early. ' + 'Filler sentence about shoes here. '.repeat(6)
const CHANGED = PAGE + ' New: the Speedgoat 6 replaces the old model with a stiffer plate and wider toe box.'

test('meaningfulChange: digit churn and tiny edits are ignored, real edits count', () => {
  assert.equal(meaningfulChange('12 comments. Posted on 3 May 2026. ' + PAGE, '13 comments. Posted on 4 May 2026. ' + PAGE).meaningful, false)
  assert.equal(meaningfulChange(PAGE, PAGE.replace('shoes here.', 'shoes there.')).meaningful, false) // under 40 chars
  const big = 'x'.repeat(5000).replace(/(.{50})/g, '$1. ')
  assert.equal(meaningfulChange(big, big + ' One short added sentence that is over forty characters long.').meaningful, false) // under 3% of a long page
  const m = meaningfulChange(PAGE, CHANGED)
  assert.equal(m.meaningful, true)
  assert.match(m.added[0]!, /Speedgoat 6/)
})

const mk = (pages: string[], o: { fail?: boolean } = {}) => {
  let t = 1_000_000, i = 0
  const posts: string[] = []
  let summaries = 0
  const d: Deps = {
    now: () => t,
    fetch: async () => { if (o.fail) throw new Error('404'); return pages[Math.min(i, pages.length - 1)]! },
    summarize: async () => (summaries++, 'The Speedgoat 6 was added.'),
    post: (_w, text) => void posts.push(text),
  }
  return { d, posts, step: (ms: number) => void (t += ms), page: (n: number) => void (i = n), get summaries() { return summaries } }
}
const w0: Watch = { id: 'w', agentId: 'a', url: 'https://runblog.example/x', title: 'Trail runners', every: 'hourly', createdAt: 0, nextAt: 0, failures: 0 }

test('checkWatch: baseline first, quiet when unchanged, one notice on change, folded inside the 6 h gap', async () => {
  const m = mk([PAGE, PAGE, CHANGED, CHANGED + ' Another long addition about the Hoka Speedgoat 7 and its updated midsole foam stack height.'])
  let w = await checkWatch(w0, m.d)
  assert.ok(w.hash && w.text && m.posts.length === 0) // baseline only
  assert.equal(w.nextAt, 1_000_000 + EVERY_MS.hourly)
  m.step(EVERY_MS.hourly); m.page(1); w = await checkWatch(w, m.d)
  assert.equal(m.posts.length, 0)
  m.step(EVERY_MS.hourly); m.page(2); w = await checkWatch(w, m.d)
  assert.equal(m.posts.length, 1)
  assert.match(m.posts[0]!, /^Page changed: Trail runners — The Speedgoat 6 was added\.\nhttps:\/\/runblog\.example\/x$/)
  assert.equal(m.summaries, 1)
  m.step(EVERY_MS.hourly); m.page(3); const before = w.hash
  w = await checkWatch(w, m.d) // 1 h after a post: rate-limited, baseline kept so it folds into the next notice
  assert.equal(m.posts.length, 1)
  assert.equal(w.hash, before)
  m.step(LIMITS.postGapMs); w = await checkWatch(w, m.d)
  assert.equal(m.posts.length, 2)
})

test('checkWatch: model failure falls back to a plain summary; failures back off and pause after 5', async () => {
  const m = mk([PAGE, CHANGED])
  m.d.summarize = async () => { throw new Error('down') }
  let w = await checkWatch(w0, m.d)
  m.step(EVERY_MS.hourly); m.page(1); w = await checkWatch(w, m.d)
  assert.match(m.posts[0]!, /1 new passage, starting "New: the Speedgoat 6/)
  const bad = mk([], { fail: true })
  let f = w0
  for (let n = 1; n <= 5; n++) { f = await checkWatch(f, bad.d); assert.equal(f.failures, n); assert.ok(f.nextAt > bad.d.now()) }
  assert.equal(f.paused, true)
  assert.equal(bad.posts.length, 0)
})

test('routes + job: create, dedupe, limits, device-agnostic, delete, bot delete; runWatches posts to the Bot chat', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const main = ctx.agents.ensureMain()
    const req = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: H, body: body ? JSON.stringify(body) : undefined })
    const url = 'https://runblog.example/guides/x'
    assert.equal((await req('POST', '/api/page-watches', { agentId: 'nope', url, every: 'daily' })).status, 404)
    for (const bad of ['ftp://x.io/a', 'javascript:alert(1)', 'nonsense', 'http://localhost:3000/', 'http://127.0.0.1/', 'http://192.168.1.5/', 'http://printer.local/'])
      assert.equal((await req('POST', '/api/page-watches', { agentId: main.id, url: bad, every: 'daily' })).status, 400, bad)
    assert.equal((await req('POST', '/api/page-watches', { agentId: main.id, url, every: 'weekly' })).status, 400)
    const r = await req('POST', '/api/page-watches', { agentId: main.id, url, title: 'Trail <b>runners</b>', every: 'daily' })
    assert.equal(r.status, 201)
    const v = await r.json() as any
    assert.deepEqual([v.every, v.status, v.lastCheckedAt, v.title], ['daily', 'watching', null, 'Trail  runners'.replace('  ', ' ')])
    const again = await (await req('POST', '/api/page-watches', { agentId: main.id, url, every: 'hourly' })).json() as any
    assert.deepEqual([again.id, again.every], [v.id, 'hourly']) // dedupe updates the cadence
    assert.equal(((await (await req('GET', `/api/page-watches?agentId=${main.id}`)).json()) as any[]).length, 1)
    assert.equal(((await (await req('GET', '/api/page-watches?agentId=other')).json()) as any[]).length, 0)
    assert.equal((await app.request('/api/page-watches')).status, 401)

    // job: baseline, then a change posts a plain entry in the Bot's chat
    const pages = [PAGE, CHANGED]
    let i = 0, now = Date.now()
    const d: Deps = { now: () => now, fetch: async () => pages[i]!, summarize: async () => 'Something new.', post: (w, t) => ctx.tx.add(main.id, main.currentSessionId, { kind: 'assistant_text', text: t, streaming: false, plain: true }) && void w }
    const ac = new AbortController()
    await runWatches(ctx, ac.signal, d)
    now += EVERY_MS.hourly + 1; i = 1
    await runWatches(ctx, ac.signal, d)
    const texts = ctx.tx.page(main.id, undefined, 20, main.currentSessionId).map((e) => (e.body as any).text ?? '')
    assert.ok(texts.some((t: string) => t.startsWith('Page changed:')))
    assert.equal(watchesOf(ctx).get(v.id)!.failures, 0)

    // cap
    for (let n = 0; n < LIMITS.watches; n++) await req('POST', '/api/page-watches', { agentId: main.id, url: `https://e${n}.example/`, every: 'daily' })
    assert.equal((await req('POST', '/api/page-watches', { agentId: main.id, url: 'https://one-more.example/', every: 'daily' })).status, 400)
    assert.equal((await req('DELETE', `/api/page-watches/${v.id}`)).status, 200)
    assert.equal((await req('DELETE', `/api/page-watches/${v.id}`)).status, 404)

    // a stopped run does nothing; a deleted Bot's watches go
    const ab = new AbortController(); ab.abort()
    const left = watchesOf(ctx).list().length
    await runWatches(ctx, ab.signal, { ...d, fetch: async () => { throw new Error('should not fetch') } })
    assert.equal(watchesOf(ctx).list().length, left)
    const gone = ctx.agents.create({ name: 'Gone', emoji: '🙂' })
    watchesOf(ctx).put({ ...w0, id: 'g', agentId: gone.id })
    ctx.agents.remove?.(gone.id)
    await runWatches(ctx, ac.signal, d)
    if (ctx.agents.get(gone.id) === undefined) assert.equal(watchesOf(ctx).get('g'), undefined)
  } finally { cleanup() }
})
