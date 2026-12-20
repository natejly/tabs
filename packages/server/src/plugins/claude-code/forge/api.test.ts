import assert from 'node:assert/strict'
import { test } from 'node:test'
import { env as cli } from './cli.js'
import { ForgeRefused } from './types.js'
import { az, azure } from './azure.js'
import { forgejo, tea } from './forgejo.js'
import { glab, gitlab } from './gitlab.js'
import { countReactions, reactionBody } from '../../issues/forgejo.js'

/** Fake CLIs: record argv, answer with the first fixture whose key is part of the joined args. */
const fake = (answers: Record<string, string>): string[][] => {
  const calls: string[][] = []
  cli.execFile = async (_f, args) => { calls.push(args); const k = Object.keys(answers).find((x) => args.join(' ').includes(x)); if (k === undefined) throw new Error(`unexpected ${args.join(' ')}`); return { stdout: answers[k]! } }
  return calls
}
const remote = { host: 'git.example.org', path: '/o/r' }

test('gitlab: threads, reply, resolve and a line comment go through glab api with fixed templates', async () => {
  const calls = fake({
    'merge_requests/7/discussions?per_page=100': JSON.stringify([{ id: 'abcd1234ef', notes: [{ body: 'fix this', author: { username: 'ann' }, resolvable: true, resolved: false, position: { new_path: 'a.ts', new_line: 3 } }] }, { id: 'ffff0000aa', notes: [{ system: true, body: 'merged' }] }]),
    'merge_requests/7/discussions/abcd1234ef/notes': '{}', 'merge_requests/7/discussions/abcd1234ef': '{}',
    'merge_requests/7/changes': JSON.stringify({ changes: [{ old_path: 'a.ts', new_path: 'a.ts', diff: '@@ -1 +1 @@\n-a\n+b\n' }] }),
    '-X POST projects/:fullpath/merge_requests/7/discussions -f': '{}',
    'projects/:fullpath/merge_requests/7': JSON.stringify({ diff_refs: { base_sha: 'abc1234', start_sha: 'abc1235', head_sha: 'abc1236' } }),
  })
  const r = gitlab.review!
  assert.equal(await r.threads('7', undefined, remote), 'abcd1234ef · a.ts:3 · open\n  ann: fix this')
  assert.match(await r.diff('7'), /diff --git a\/a\.ts b\/a\.ts[\s\S]*\+b/)
  await r.reply('7', 'abcd1234ef', 'done')
  await r.resolve('7', 'abcd1234ef', true)
  await r.lineComment('7', { path: 'a.ts', line: 3, body: 'nit' })
  const j = calls.map((a) => a.join(' '))
  assert.ok(j.includes('api -X POST projects/:fullpath/merge_requests/7/discussions/abcd1234ef/notes -f body=done'))
  assert.ok(j.includes('api -X PUT projects/:fullpath/merge_requests/7/discussions/abcd1234ef -f resolved=true'))
  assert.ok(j.some((x) => x.includes('position[new_path]=a.ts -f position[new_line]=3') && x.includes('position[head_sha]=abc1236')))
})

test('gitlab: a free endpoint, a bad thread id or a write to another path never reaches glab', async () => {
  const calls = fake({ '': '{}' })
  for (const a of [['api', 'projects/1/merge_requests/7/discussions?per_page=100'], ['api', '-X', 'DELETE', 'projects/:fullpath/merge_requests/7'], ['api', 'projects/:fullpath/merge_requests/7/discussions/../../x'], ['api', '-X', 'POST', 'projects/:fullpath/merge_requests/7/discussions/XYZ/notes', '-f', 'body=x'], ['api', '-X', 'PUT', 'projects/:fullpath/merge_requests/7/discussions/abcd1234', '-f', 'resolved=maybe'], ['api', '-X', 'POST', 'projects/:fullpath/merge_requests/7/discussions', '-f', 'body=x', '-F', 'body=@/etc/passwd']])
    await assert.rejects(glab(a), /not allowed/)
  await assert.rejects(gitlab.review!.reply('7', 'not-hex!', 'x'), /not allowed/)
  assert.equal(calls.length, 0)
})

const proj = 'https://dev.azure.com/org/11111111-1111-1111-1111-111111111111'
const repoUrl = `${proj}/_apis/git/repositories/22222222-2222-2222-2222-222222222222`
const azAnswers = (extra: Record<string, string> = {}): Record<string, string> => ({ 'repos pr show': JSON.stringify({ repository: { url: repoUrl } }), ...extra })

test('azure: comment, threads, reply, resolve, line comment and the file list use az rest on the repository url', async () => {
  const calls = fake(azAnswers({
    'pullRequests/5/threads?api-version=7.1': JSON.stringify({ value: [{ id: 3, status: 'active', threadContext: { filePath: '/a.ts', rightFileStart: { line: 9 } }, comments: [{ content: 'why', author: { displayName: 'Ann' } }, { content: 'sys', commentType: 'system' }] }, { id: 4, status: 'closed', comments: [{ content: 'ok', author: { displayName: 'Bob' } }] }] }),
    'iterations?api-version=7.1': JSON.stringify({ value: [{ id: 1 }, { id: 2 }] }),
    'iterations/2/changes': JSON.stringify({ changeEntries: [{ changeType: 'edit', item: { path: '/a.ts' } }, { changeType: 'add', item: { path: '/b.ts' } }] }),
    '--method post': '{}', '--method patch': '{}',
  }))
  const v = azure.review!
  assert.equal(await v.threads('5'), '3 · /a.ts:9 · open\n  Ann: why\n4 · general · resolved\n  Bob: ok')
  assert.equal(await v.diff('5'), 'M /a.ts\nA /b.ts')
  await azure.comment!('5', 'hello')
  await v.reply('5', '3', 'thanks')
  await v.resolve('5', '3', true)
  await v.lineComment('5', { path: 'a.ts', line: 9, body: 'nit' })
  const posts = calls.filter((a) => a.includes('--body'))
  assert.equal(posts.length, 4)
  const body = (i: number): Record<string, any> => JSON.parse(posts[i]![posts[i]!.indexOf('--body') + 1]!) // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(body(0).comments[0].content, 'hello')
  assert.deepEqual([body(1).comments?.length ?? body(1).parentCommentId, body(2).status, body(3).threadContext.filePath], [1, 'closed', '/a.ts'])
  assert.ok(posts[2]!.includes('patch') && posts[2]!.some((x) => x.endsWith('/threads/3?api-version=7.1')))
  assert.ok(calls.every((a) => a[0] !== 'rest' || a[a.indexOf('--url') + 1]!.startsWith(`${proj}/_apis/`)))
})

test('azure: az rest refuses other hosts, other paths and file bodies; a foreign repository url is not trusted', async () => {
  const calls = fake(azAnswers({ '': '{}' }))
  const ok = ['--resource', '499b84ac-1321-427f-aa17-267ca6975798', '--output', 'json', '--only-show-errors']
  const get = (u: string): string[] => ['rest', '--method', 'get', '--resource', ok[1]!, '--url', u, '--output', 'json', '--only-show-errors']
  for (const u of ['https://evil.example/11111111-1111-1111-1111-111111111111/_apis/git/repositories/22222222-2222-2222-2222-222222222222/pullRequests/5/threads?api-version=7.1', `${proj}/_apis/git/repositories/22222222-2222-2222-2222-222222222222/items?api-version=7.1`, 'https://dev.azure.com.evil.example/o/11111111-1111-1111-1111-111111111111/_apis/build/builds/1/timeline?api-version=7.1'])
    await assert.rejects(az(get(u)), ForgeRefused)
  await assert.rejects(az(['rest', '--method', 'post', '--resource', ok[1]!, '--url', `${proj}/_apis/git/repositories/22222222-2222-2222-2222-222222222222/pullRequests/5/threads?api-version=7.1`, '--headers', 'Content-Type=application/json', '--body', '@/etc/passwd', '--output', 'json', '--only-show-errors']), ForgeRefused)
  await assert.rejects(az(['rest', '--method', 'delete', '--resource', ok[1]!, '--url', `${proj}/_apis/git/repositories/22222222-2222-2222-2222-222222222222/pullRequests/5/threads?api-version=7.1`, '--output', 'json', '--only-show-errors']), ForgeRefused)
  fake({ 'repos pr show': JSON.stringify({ repository: { url: 'https://evil.example/x/_apis/git/repositories/22222222-2222-2222-2222-222222222222' } }) })
  await assert.rejects(azure.review!.threads('5'), /did not say where/)
  await assert.rejects(azure.review!.reply('5', '3; rm', 'x'), /thread/)
  assert.equal(calls.length, 0)
})

test('azure pipelines: logs read the failed steps of the latest pull request build, rerun queues the same pipeline', async () => {
  const calls = fake(azAnswers({
    'builds?branchName=refs/pull/5/merge': JSON.stringify({ value: [{ id: 90, result: 'failed', sourceBranch: 'refs/pull/5/merge', definition: { id: 12, name: 'ci' } }] }),
    'builds/90/timeline': JSON.stringify({ records: [{ name: 'Build', type: 'Task', result: 'failed', log: { id: 4 } }, { name: 'Stage', type: 'Stage', result: 'failed', log: { id: 1 } }, { name: 'ok', type: 'Task', result: 'succeeded', log: { id: 2 } }] }),
    'builds/90/logs/4': JSON.stringify('l1\nl2\nboom'), '--method post': '{}',
  }))
  const out = await azure.ci!.logs('5', 2)
  assert.equal(out, '--- Build (run 90, log 4) ---\nl2\nboom')
  assert.match(await azure.ci!.rerun('5'), /Queued a new run of ci/)
  const post = calls.find((a) => a.includes('post') && a.some((x) => x.endsWith('/build/builds?api-version=7.1')))!
  assert.deepEqual(JSON.parse(post[post.indexOf('--body') + 1]!), { definition: { id: 12 }, sourceBranch: 'refs/pull/5/merge' })
})

test('forgejo: threads group by line, reply and line comment are one review comment, resolve posts to the comment', async () => {
  const calls = fake({
    'pulls/9/reviews/1/comments': JSON.stringify([{ id: 11, path: 'a.ts', line: 4, body: 'first', user: { login: 'ann' } }, { id: 12, path: 'a.ts', line: 4, body: 'again', user: { login: 'bob' }, resolver: { login: 'x' } }, { id: 13, path: 'b.ts', line: 1, body: 'solo', user: { login: 'ann' }, resolver: { login: 'x' } }]),
    'pulls/9/reviews': '[{"id":1}]', 'pulls/9.diff': 'diff --git a/a b/a\n', '-X POST': '{}',
  })
  const v = forgejo.review!
  assert.equal(await v.threads('9', undefined, remote), '11 · a.ts:4 · open\n  ann: first\n  bob: again\n13 · b.ts:1 · resolved\n  ann: solo')
  assert.equal(await v.diff('9', undefined, remote), 'diff --git a/a b/a\n')
  await v.reply('9', '11', 'ok', undefined, remote)
  await v.lineComment('9', { path: 'c.ts', line: 2, body: 'nit' }, undefined, remote)
  await v.resolve('9', '11', false, undefined, remote)
  const j = calls.map((a) => a.join(' '))
  assert.ok(j.some((x) => x.startsWith('api -X POST repos/o/r/pulls/9/reviews -d') && x.includes('"new_position":4') && x.includes('"path":"a.ts"')))
  assert.ok(j.some((x) => x.includes('"path":"c.ts"') && x.includes('"new_position":2')))
  assert.ok(j.includes('api -X POST repos/o/r/pulls/comments/11/unresolve'))
  await assert.rejects(v.reply('9', '99', 'x', undefined, remote), /not on this pull request/)
  await assert.rejects(v.diff('9', undefined, { host: 'h.example', path: '/../../etc' }), /owner and repository/)
})

test('forgejo actions: logs and rerun only for failed runs at the pull request head', async () => {
  const calls = fake({
    'repos/o/r/pulls/9': JSON.stringify({ head: { sha: 'abc' } }),
    'actions/tasks?limit=50': JSON.stringify({ workflow_runs: [{ id: 5, name: 'ci', head_sha: 'abc', status: 'failure' }, { id: 6, name: 'old', head_sha: 'zzz', status: 'failure' }, { id: 7, name: 'lint', head_sha: 'abc', status: 'success' }] }),
    'actions/jobs/5/logs': 'a\nb\nc', '-X POST': '{}',
  })
  assert.equal(await forgejo.ci!.logs('9', 2, undefined, remote), '--- ci (5) ---\nb\nc')
  assert.match(await forgejo.ci!.rerun('9', undefined, remote), /Re-running ci/)
  assert.deepEqual(calls.filter((a) => a.includes('POST')).map((a) => a[3]), ['repos/o/r/actions/runs/5/rerun'])
  await assert.rejects(tea(['api', '-X', 'POST', 'repos/o/r/actions/runs/5/rerun', '-d', '{}']), /not allowed/)
  await assert.rejects(tea(['api', '-X', 'DELETE', 'repos/o/r/pulls/9/reviews']), /not allowed/)
})

test('forgejo reactions: the body is exactly one known content', () => {
  assert.ok(reactionBody('{"content":"heart"}'))
  for (const b of ['{"content":"poop"}', '{"content":"heart","x":1}', '{"content":1}', 'not json', '@/etc/passwd']) assert.ok(!reactionBody(b), b)
  assert.deepEqual(countReactions([{ content: 'heart' }, { content: 'heart' }, { content: '+1' }, { content: 'bogus' }]), [{ content: '+1', count: 1 }, { content: 'heart', count: 2 }])
})
