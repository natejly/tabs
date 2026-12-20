import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { homes, parseClaudeJson, parseCodexToml, toml } from './found.js'
import { approved, envSource, expand, forSession, forgetEnv, lookupEnv, parse, sessionServers, signature, store, threads, view, warmEnv, type Wire } from './model.js'

test('${VAR} references: default, env: form, unset names reported', () => {
  const unset = new Set<string>()
  const get = (n: string) => ({ A: 'a', E: '' })[n]
  assert.equal(expand('x-${A}-${env:A}-${B:-d}-${E:-e}', get, unset), 'x-a-a-d-e')
  assert.equal(unset.size, 0)
  assert.equal(expand('${NOPE}/${A}', get, unset), '/a')
  assert.deepEqual([...unset], ['NOPE'])
})

test("Codex config.toml: tables, inline tables, multi-line arrays and passed-through variables", () => {
  const t = `
model = "gpt"
[mcp_servers.docs]
command = "npx"
args = [
  "-y", "@x/docs", # comment
]
env = { TOKEN = "sk-live-123", REF = "\${HOME_TOKEN}" }
env_vars = ["PATH_X"]
[mcp_servers.web]
url = "https://example.com/mcp"
bearer_token_env_var = "WEB_TOKEN"
[mcp_servers.web.http_headers]
X-Key = "literal"
`
  assert.equal((toml(t).mcp_servers as Record<string, unknown>).docs !== undefined, true)
  const f = parseCodexToml(t)
  const docs = f.find((x) => x.name === 'docs')!
  assert.deepEqual(docs.args, ['-y', '@x/docs'])
  assert.deepEqual(docs.env, [{ name: 'TOKEN', value: '' }, { name: 'REF', value: '${HOME_TOKEN}' }, { name: 'PATH_X', value: '${PATH_X:-}' }])
  assert.deepEqual(docs.valuesToEnter, ['TOKEN'])
  const web = f.find((x) => x.name === 'web')!
  assert.deepEqual(web.headers, [{ name: 'X-Key', value: '' }, { name: 'Authorization', value: 'Bearer ${WEB_TOKEN}' }])
})

test('Claude .claude.json: user servers, project servers, sse unsupported, written secrets stay behind', () => {
  const f = parseClaudeJson(JSON.stringify({ mcpServers: { a: { command: 'x', env: { K: 'secret', R: '${R}' } }, s: { type: 'sse', url: 'https://s' } }, projects: { '/p': { mcpServers: { b: { url: 'https://b', headers: { Authorization: 'Bearer abc' } } } } } }))
  assert.equal(f.length, 3)
  assert.deepEqual(f[0]!.env, [{ name: 'K', value: '' }, { name: 'R', value: '${R}' }])
  assert.equal(f[1]!.unsupported, 'sse')
  assert.equal(f[2]!.project, '/p')
  assert.deepEqual(f[2]!.valuesToEnter, ['Authorization header'])
})

test('a session gets only approved, switched-on servers, with references filled; secrets never reach the page', async () => {
  const m = makeCtx(new FakeClaude([]))
  const ctx = m.ctx
  try {
    homes.home = () => m.root
    envSource.login = async () => ({ FROM_LOGIN: 'login-value' })
    forgetEnv(); await warmEnv()
    assert.equal(lookupEnv()('FROM_LOGIN'), 'login-value')
    const r = store(ctx).put(parse(ctx, { name: 'docs', type: 'stdio', command: 'npx', args: ['--k', '${FROM_LOGIN}'], env: { KEY: { value: 'hunter2', secret: true as const }, MODE: { value: '${NOT_SET_ANYWHERE_X}' } }, enabled: true }))
    const s = { id: 's1', repoId: 'repo-1' }
    assert.deepEqual(sessionServers(ctx, s).servers, {}, 'sharing is off by default')
    ctx.settings.put({ plugins: { 'code-mcp': { share: true } } }, 'owner')
    assert.match(sessionServers(ctx, s).notes[0]!, /approve it/, 'not approved: left out')
    const pending = store(ctx).get(r.id)!
    store(ctx).put({ ...pending, approvedSig: signature(pending) })
    assert.match(sessionServers(ctx, s).notes[0]!, /\$NOT_SET_ANYWHERE_X is not set/)
    const fixed = { ...store(ctx).get(r.id)!, env: { KEY: { value: 'x', secret: true as const }, MODE: { value: 'fast' } } }
    store(ctx).put({ ...fixed, approvedSig: signature(fixed) })
    // changing what runs voids the approval; a changed secret alone does not
    const edited = parse(ctx, { command: 'npx2' }, store(ctx).get(r.id)!)
    assert.equal(approved(edited), false)
    const rotated = parse(ctx, { env: { KEY: { value: 'new', secret: true as const }, MODE: { value: 'fast' } } }, store(ctx).get(r.id)!)
    assert.equal(approved(rotated), true)
    store(ctx).put(rotated)
    const got = sessionServers(ctx, s).servers.docs as Extract<Wire, { type: 'stdio' }>
    assert.deepEqual(got.args, ['--k', 'login-value'])
    assert.equal(got.env!.KEY, 'new')
    assert.equal(got.env!.MODE, 'fast')
    assert.equal(JSON.stringify(view(store(ctx).get(r.id)!)).includes('new'), false)
    // project switch, then the thread's own switch over it
    store(ctx).put({ ...store(ctx).get(r.id)!, projects: ['other'] })
    assert.deepEqual(sessionServers(ctx, s).servers, {})
    threads(ctx).put({ id: 's1', servers: { [r.id]: true }, skills: { review: false, keep: true } })
    assert.ok(sessionServers(ctx, s).servers.docs)
    assert.deepEqual(forSession(ctx, s, () => {}).deny, ['Skill(review)'])
    threads(ctx).put({ id: 's1', servers: { [r.id]: false } })
    store(ctx).put({ ...store(ctx).get(r.id)!, projects: [] })
    assert.deepEqual(sessionServers(ctx, s).servers, {})
  } finally { m.cleanup() }
})

test('Finish sign-in only reaches a loopback redirect that carries a code', async () => {
  const { loopbackUrl, codexServers } = await import('./agentsignin.js')
  assert.equal(loopbackUrl('http://localhost:1455/auth/callback?code=abc&state=x').port, '1455')
  for (const bad of ['https://evil.example/cb?code=1', 'http://localhost:1455/cb', 'http://169.254.169.254/?code=1', 'not a url']) assert.throws(() => loopbackUrl(bad), `${bad} is refused`)
  assert.deepEqual(codexServers(JSON.stringify([{ name: 'a', auth_status: 'not_logged_in' }, { name: 'b', auth_status: 'o_auth' }])).map((s) => [s.name, s.needsSignIn]), [['a', true], ['b', false]])
})
