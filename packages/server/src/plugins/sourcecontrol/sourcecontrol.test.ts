// Token store, forge gateway and the four REST drivers, against a fake fetch. No real host is contacted.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { bitbucket } from '../claude-code/forge/bitbucket.js'
import { gitcafe } from '../claude-code/forge/gitcafe.js'
import { origin } from '../claude-code/forge/origin.js'
import { tanstack } from '../claude-code/forge/tanstack.js'
import { gitcafeIssues, tanstackIssues } from '../issues/token.js'
import { deps as net, forgeCall, bindGateway, ForgeCallError } from './gateway.js'
import { matchTemplate } from './hosts.js'
import { bind, deps as tdeps, save, tokenFor, view } from './tokens.js'

const rows = new Map<string, any>() // eslint-disable-line @typescript-eslint/no-explicit-any
const events: string[] = []
let on = true
const ctx = {
  cfg: { dataRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'sc-')) },
  settings: { pluginSetting: () => on },
  audit: { log: (k: string, _a: unknown, d: unknown) => { events.push(`${k} ${JSON.stringify(d)}`) } },
  store: () => ({ list: () => [...rows.values()], put: (r: { id: string }) => rows.set(r.id, r), del: (id: string) => rows.delete(id) }),
} as unknown as Ctx
bind(ctx); bindGateway(ctx)
tdeps.env = () => ({})
tdeps.origin = async () => { throw new Error('not signed in') }

const TOKEN = 'tok_SECRET_abcd1234'
type Hit = { method: string; url: string; auth?: string; body?: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const fake = (routes: Record<string, unknown | ((h: Hit) => Response)>): Hit[] => {
  const hits: Hit[] = []
  net.fetch = async (url, init) => {
    const h: Hit = { method: init.method ?? 'GET', url, auth: (init.headers as Record<string, string>).authorization, body: init.body ? JSON.parse(String(init.body)) : undefined }
    hits.push(h)
    const key = Object.keys(routes).find((k) => `${h.method} ${url}`.includes(k))
    if (!key) return new Response('{"error":"no route"}', { status: 404 })
    const v = routes[key]
    return typeof v === 'function' ? (v as (h: Hit) => Response)(h) : new Response(typeof v === 'string' ? v : JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return hits
}
const reset = (): void => { rows.clear(); events.length = 0; on = true }

test('templates: only fixed endpoints match; dot segments, encoded slashes and wrong methods do not', () => {
  assert.ok(matchTemplate('tanstack', 'GET', '/repos/a/b/pulls/12'))
  assert.equal(matchTemplate('tanstack', 'DELETE', '/repos/a/b/pulls/12'), undefined)
  assert.equal(matchTemplate('tanstack', 'GET', '/repos/a/b/pulls/../../../user'), undefined)
  assert.equal(matchTemplate('tanstack', 'GET', '/repos/a%2fb/pulls/1'), undefined)
  assert.equal(matchTemplate('tanstack', 'GET', '/repos/a/b/pulls/1?x=1'), undefined)
  assert.equal(matchTemplate('bitbucket', 'POST', '/repositories/a/b/pullrequests/1/merge/../../../x'), undefined)
})

test('tokens: last four only, sealed on disk, switch off means no token, env is a third source', async () => {
  reset()
  const v = await save(ctx, { kind: 'tanstack', token: TOKEN })
  assert.equal(v.find((x) => x.kind === 'tanstack')!.last4, '1234')
  assert.ok(![...rows.values()].some((r) => JSON.stringify(r).includes('SECRET')), 'the sealed row never holds the plain token')
  assert.ok(!JSON.stringify(view(ctx)).includes('SECRET'))
  assert.ok(!events.join('\n').includes('SECRET'))
  assert.equal((await tokenFor('tanstack', 'source.tanstack.com'))?.token, TOKEN)
  on = false
  assert.equal(await tokenFor('tanstack', 'source.tanstack.com'), undefined)
  on = true; rows.clear()
  tdeps.env = () => ({ SRC_TOKEN: 'env_token_9999' })
  assert.deepEqual(await tokenFor('tanstack', 'source.tanstack.com'), { token: 'env_token_9999', source: 'env' })
  tdeps.env = () => ({})
  await assert.rejects(save(ctx, { kind: 'tanstack', token: 'has space in it' }), /8 to 2000/)
  await assert.rejects(save(ctx, { kind: 'github', host: 'evil.test', token: TOKEN }), /./)
})

test('gateway: refuses when off, to other hosts, off-template paths; never logs the token; redirects off host are not followed', async () => {
  reset(); await save(ctx, { kind: 'tanstack', token: TOKEN })
  const hits = fake({ '/user': { username: 'me' }, '/repos/a/b/pulls/1': (h: Hit) => h.url.includes('redir') ? new Response('', { status: 302, headers: { location: 'https://evil.test/x' } }) : new Response('{"number":1}') })
  assert.equal((await forgeCall('tanstack', { path: '/user' })).status, 200)
  assert.equal(hits[0]!.auth, `Bearer ${TOKEN}`)
  await assert.rejects(forgeCall('tanstack', { path: '/user', host: 'evil.test' }), ForgeCallError)
  await assert.rejects(forgeCall('tanstack', { path: '/admin/everything' }), /not an allowed call/)
  net.fetch = async () => new Response('', { status: 302, headers: { location: 'https://evil.test/steal' } })
  await assert.rejects(forgeCall('tanstack', { path: '/user' }), /./)
  assert.ok(events.some((e) => e.startsWith('source_token_used')))
  assert.ok(!events.join('\n').includes('SECRET'))
  on = false
  await assert.rejects(forgeCall('tanstack', { path: '/user' }), /off/)
})

test('bitbucket: opens a pull request with the token, reads it, merges it, ', async () => {
  reset(); await save(ctx, { kind: 'bitbucket', token: TOKEN })
  const remote = { host: 'bitbucket.org', path: '/ws/repo' }
  const hits = fake({
    'POST https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests': { id: 7, links: { html: { href: 'https://bitbucket.org/ws/repo/pull-requests/7' } } },
    'GET https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests/7': { id: 7, state: 'OPEN', title: 'T', source: { branch: { name: 'feat' }, commit: { hash: 'abc' } }, links: { html: { href: 'https://bitbucket.org/ws/repo/pull-requests/7' } } },
    'POST https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests/7/merge': { id: 7, state: 'MERGED' },
  })
  const url = await bitbucket.open!({ base: 'main', head: 'feat', title: 'T', body: 'b', draft: false }, undefined, remote)
  assert.match(url, /pull-requests\/7/)
  assert.equal(hits[0]!.body.source.branch.name, 'feat')
  const v = await bitbucket.view('7', undefined, remote)
  assert.ok(v.ok && v.pr.number === 7)
  await bitbucket.act!.merge!('7', { method: 'squash' }, undefined, remote)
  assert.ok(hits.some((h) => h.method === 'POST' && h.url.endsWith('/pullrequests/7/merge')))
})

test('gitcafe: the native stack lands through the stack with its revision', async () => {
  reset(); await save(ctx, { kind: 'gitcafe', token: TOKEN })
  const remote = { host: 'git.cafe', path: '/o/r' }
  const hits = fake({
    'GET https://git.cafe/api/repos/o/r/pulls/3/stack': { stack: { number: 11, revision: 9, members: [{ pullRequestNumber: 2, position: 1, state: 'open' }, { pullRequestNumber: 3, position: 2, state: 'open' }] } },
    'GET https://git.cafe/api/repos/o/r/pulls/3': { number: 3, state: 'open', title: 'T', version: 5, headOid: 'h1', baseOid: 'b1', headRef: 'feat', stack: { id: 's1', number: 3 } },
    'POST https://git.cafe/api/repos/o/r/pulls/stacks/11/land-through': { state: 'queued' },
    'POST https://git.cafe/api/repos/o/r/pulls/3/merge': { ok: true },
  })
  const said = await gitcafe.stack!.merge('3', {}, undefined, remote)
  assert.match(said, /#2, #3/)
  const post = hits.find((h) => h.method === 'POST')!
  assert.equal(post.body.expectedRevision, 9)
  assert.ok(post.body.requestId)
})

test('tanstack: merge sends the head sha; ci logs read the failed job; rerun asks for failed jobs only', async () => {
  reset(); await save(ctx, { kind: 'tanstack', token: TOKEN })
  const remote = { host: 'source.tanstack.com', path: '/@o/r' }
  const hits = fake({
    'GET https://source.tanstack.com/api/v1/repos/o/r/pulls/4/stack': { members: [{ number: 3 }, { number: 4 }] },
    'GET https://source.tanstack.com/api/v1/repos/o/r/pulls/4': { number: 4, state: 'open', title: 'T', head: 'feat', headSha: 'sha4' },
    'PUT https://source.tanstack.com/api/v1/repos/o/r/pulls/4/merge': { merged: true },
    'GET https://source.tanstack.com/api/v1/repos/o/r/ci/runs/run1/jobs/job1/logs': () => new Response('line1\nline2 boom\n', { headers: { 'x-log-steps': '[{"lines":2}]' } }),
    'GET https://source.tanstack.com/api/v1/repos/o/r/ci/runs/run1': { jobs: [{ jobId: 'job1', name: 'test' }] },
    'GET https://source.tanstack.com/api/v1/repos/o/r/ci/runs': { items: [{ id: 'run1', headSha: 'sha4' }] },
    'GET https://source.tanstack.com/api/v1/repos/o/r/check-runs': [{ jobId: 'job1', conclusion: 'failure' }],
    'POST https://source.tanstack.com/api/v1/repos/o/r/ci/runs/run1/rerun': { ok: true },
  })
  const msg = await tanstack.stack!.merge('4', { method: 'squash' }, undefined, remote)
  assert.match(msg, /#3/)
  const put = hits.find((h) => h.method === 'PUT')!
  assert.deepEqual(put.body, { merge_method: 'squash', sha: 'sha4' })
  assert.match(await tanstack.ci!.logs!('4', 50, undefined, remote), /boom/)
  await tanstack.ci!.rerun!('4', undefined, remote)
  assert.deepEqual(hits.find((h) => h.url.endsWith('/rerun'))!.body, { failedOnly: true })
})

test('origin: reads a pull request and merges with the expected head', async () => {
  reset(); await save(ctx, { kind: 'origin', token: TOKEN })
  const remote = { host: 'origin.cursor.com', path: '/o/r' }
  const hits = fake({
    'GET https://api.cursor.com/v1/origin/repos/o/r/pulls/5': { number: 5, state: 'open', title: 'T', head: { ref: 'feat', sha: 'h5' } },
    'POST https://api.cursor.com/v1/origin/repos/o/r/pulls/5/merge': { ok: true },
  })
  const v = await origin.view('5', undefined, remote)
  assert.ok(v.ok)
  await origin.act!.merge!('5', { method: 'merge' }, undefined, remote)
  assert.equal(hits.find((h) => h.method === 'POST')!.body.expectedHeadSha, 'h5')
})

test('origin: failed checks with their title and link, diff, threads, reply, resolve and an inline comment (fake server)', async () => {
  reset(); await save(ctx, { kind: 'origin', token: TOKEN })
  const remote = { host: 'origin.cursor.com', path: '/o/r' }
  const base = 'https://api.cursor.com/v1/origin/repos/o/r'
  const hits = fake({
    [`GET ${base}/pulls/5/files`]: { files: [{ filename: 'a.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }, { filename: 'big.bin', status: 'added' }] },
    [`GET ${base}/pulls/5/comments`]: { comments: [
      { id: 'c1', body: 'rename this', author: { user: { handle: 'ann' } }, createdAt: 'x', thread: { id: 'th1', path: 'a.ts', endLine: 7, resolvedAt: 'z', version: { headSha: 'abcdef1' } } },
      { id: 'c2', body: 'done', author: { user: { handle: 'bo' } }, createdAt: 'y', thread: { id: 'th1', path: 'a.ts', endLine: 7, resolvedAt: 'z' } },
      { id: 'c3', body: 'general note', createdAt: 'z' },
    ] },
    [`GET ${base}/commits/abcdef1/check-runs`]: { checkRuns: [{ name: 'lint', conclusion: 'success' }, { name: 'unit', status: 'completed', conclusion: 'failure', output: { title: '3 tests failed' }, detailsUrl: 'https://cursor.com/runs/9' }] },
    [`GET ${base}/pulls/5`]: { number: 5, state: 'open', title: 'T', head: { ref: 'feat', sha: 'abcdef1' } },
    [`POST ${base}/pulls/5/comments`]: { ok: true },
    [`PATCH ${base}/pulls/threads/th1`]: { ok: true },
    [`POST ${base}/pulls/5/reviews`]: { ok: true },
  })
  const logs = await origin.ci!.logs('5', 50, undefined, remote)
  assert.match(logs, /--- unit \(failure\) ---\n3 tests failed\nLog: https:\/\/cursor\.com\/runs\/9/)
  assert.ok(!/lint/.test(logs))
  assert.match(await origin.ci!.rerun('5', undefined, remote), /no endpoint/)
  const diff = await origin.review!.diff('5', undefined, remote)
  assert.match(diff, /diff --git a\/a\.ts b\/a\.ts\n--- a\/a\.ts\n\+\+\+ b\/a\.ts\n@@ -1 \+1 @@/)
  assert.match(diff, /new file mode 100644\n\(too large to show/)
  const th = await origin.review!.threads('5', undefined, remote)
  assert.match(th, /^th1 · a\.ts:7 · resolved\n {2}ann: rename this\n {2}bo: done$/)
  assert.ok(!th.includes('general note')) // only comments anchored to a file are thread comments
  await origin.review!.reply('5', 'th1', 'ok', undefined, remote)
  assert.deepEqual(hits.find((h) => h.method === 'POST' && h.url.endsWith('/comments'))!.body, { body: 'ok', threadId: 'th1' })
  await origin.review!.resolve('5', 'th1', false, undefined, remote)
  assert.deepEqual(hits.find((h) => h.method === 'PATCH')!.body, { resolved: false })
  await origin.review!.lineComment('5', { path: 'a.ts', line: 3, body: 'hm' }, undefined, remote)
  assert.deepEqual(hits.find((h) => h.url.endsWith('/reviews'))!.body.comments, [{ body: 'hm', inline: { path: 'a.ts', side: 'right', startLine: 3, endLine: 3 } }])
  await assert.rejects(origin.review!.resolve('5', '../../x', true, undefined, remote), /thread/) // an id is plain characters only
  assert.equal(matchTemplate('origin', 'PATCH', '/v1/origin/repos/o/r/pulls/threads/../x'), undefined)
})

test('issues: TanStack lists and files through the gateway; GitCafe is read-only', async () => {
  reset(); await save(ctx, { kind: 'tanstack', token: TOKEN }); await save(ctx, { kind: 'gitcafe', token: TOKEN })
  fake({
    'GET https://source.tanstack.com/api/v1/repos/o/r/issues': { items: [{ number: 8, title: 'Bug', state: 'open', author: 'ann', labels: ['bug'], createdAt: 1 }] },
    'POST https://source.tanstack.com/api/v1/repos/o/r/issues': { number: 9 },
  })
  const c = { scope: { id: 's', tracker: 'tanstack' as const, scope: 'o/r' } }
  const list = await tanstackIssues.list(c, { state: 'open' } as never)
  assert.equal(list[0]!.key, '8')
  assert.equal((await tanstackIssues.create(c, { title: 'New' } as never)).key, '9')
  await assert.rejects(gitcafeIssues.create({ scope: { id: 's', tracker: 'gitcafe', scope: 'o/r' } }, { title: 'x' } as never), /read-only/)
})
