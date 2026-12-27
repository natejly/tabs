import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { liftArgs, liftUrl } from './lift.js'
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

test("a server with the fake provider does not run the owner's login shell", { skip: process.platform === 'win32' }, async () => {
  const saved = { SHELL: process.env.SHELL, BOATHOUSE_FAKE_PROVIDER: process.env.BOATHOUSE_FAKE_PROVIDER, FROM_SHELL_X: process.env.FROM_SHELL_X }
  const set = (e: Record<string, string | undefined>) => { for (const [k, v] of Object.entries(e)) if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try {
    set({ SHELL: '/bin/sh', FROM_SHELL_X: 'seen', BOATHOUSE_FAKE_PROVIDER: undefined })
    assert.equal((await envSource.login()).FROM_SHELL_X, 'seen')
    set({ BOATHOUSE_FAKE_PROVIDER: '1' })
    assert.deepEqual(await envSource.login(), {})
  } finally { set(saved) }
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

test('a Bot-started or tainted session gets a shared server only when the owner switched it on for that session', () => {
  const m = makeCtx(new FakeClaude([]))
  const ctx = m.ctx
  try {
    ctx.settings.put({ plugins: { 'code-mcp': { share: true } } }, 'owner')
    const r0 = parse(ctx, { name: 'docs', type: 'stdio', command: 'npx', enabled: true })
    const r = store(ctx).put({ ...r0, approvedSig: signature(r0) })
    assert.ok(sessionServers(ctx, { id: 'own', trusted: true }).servers.docs, 'owner-started, clean: gets it')
    assert.ok(sessionServers(ctx, { id: 'old' }).servers.docs, 'callers that say nothing keep the old behaviour')
    const t = sessionServers(ctx, { id: 'bot', trusted: false })
    assert.deepEqual(t.servers, {})
    assert.match(t.notes[0]!, /not started by you or has read outside content/)
    threads(ctx).put({ id: 'bot', servers: { [r.id]: false } })
    assert.deepEqual(sessionServers(ctx, { id: 'bot', trusted: false }).servers, {})
    threads(ctx).put({ id: 'bot', servers: { [r.id]: true } })
    assert.ok(sessionServers(ctx, { id: 'bot', trusted: false }).servers.docs, 'the owner\'s own switch for this session is the ask')
  } finally { m.cleanup() }
})

const ARGS = ['-y', 'mcp-remote', 'https://x.example/mcp', '--header', 'Authorization: Bearer sk-live-aaaaaaaaaaaaaaaaaaaa', '--api-key', 'hunter2hunter2', '--token=abc12345', 'ghp_' + 'a'.repeat(36), 'X-Api-Key:k9k9k9k9', '--header', 'Authorization: Bearer ${GH_TOKEN}', '--name', 'plain', 'Bearer zzz999zzz', '--port', '8080']

test('imported entries leave a secret in args or the URL behind, like an env value', () => {
  const f = parseClaudeJson(JSON.stringify({ mcpServers: { a: { command: 'npx', args: ARGS }, b: { url: 'https://user:pw123456@host.example/mcp?key=abc123&x=1&tok=${T}&session=sk-' + 'q'.repeat(24) } } }))
  const text = JSON.stringify(f)
  for (const secret of ['sk-live-aaaa', 'hunter2hunter2', 'abc12345', 'ghp_aaaa', 'k9k9k9k9', 'zzz999zzz', 'pw123456', 'abc123', 'sk-qqqq']) assert.ok(!text.includes(secret), `${secret} must not travel`)
  const a = f[0]!
  assert.deepEqual(a.args!.slice(0, 4), ['-y', 'mcp-remote', 'https://x.example/mcp', '--header'])
  assert.ok(a.args!.includes('Authorization: Bearer ${GH_TOKEN}') && a.args!.includes('plain') && a.args!.includes('8080'), 'references and plain values stay')
  assert.equal(a.valuesToEnter.length, 6)
  assert.equal(f[1]!.url, 'https://user:${MCP_SECRET_URL_1}@host.example/mcp?key=${MCP_SECRET_URL_2}&x=1&tok=${T}&session=${MCP_SECRET_URL_3}')
  assert.equal(f[1]!.valuesToEnter.length, 3)
})

test('a secret typed into args or the URL is sealed on save, shown as a reference, and filled in for the session', () => {
  const m = makeCtx(new FakeClaude([]))
  const ctx = m.ctx
  try {
    ctx.settings.put({ plugins: { 'code-mcp': { share: true } } }, 'owner')
    const a = parse(ctx, { name: 'docs', type: 'stdio', command: 'npx', args: ['mcp-remote', '--header', 'Authorization: Bearer sk-live-aaaaaaaaaaaaaaaaaaaa', '--token', 'hunter2hunter2'], enabled: true })
    assert.deepEqual(a.args, ['mcp-remote', '--header', 'Authorization: Bearer ${TABS_SECRET_1}', '--token', '${TABS_SECRET_2}'])
    const u = parse(ctx, { name: 'web', type: 'http', url: 'https://host.example/mcp?key=abc123&x=1', enabled: true })
    assert.equal(u.url, 'https://host.example/mcp?key=${TABS_SECRET_1}&x=1')
    for (const r of [a, u]) {
      assert.ok(!JSON.stringify(r).includes('hunter2') && !JSON.stringify(r).includes('abc123') && !JSON.stringify(r).includes('sk-live'), 'sealed in the store')
      assert.ok(!JSON.stringify(view(r)).includes('secrets'), 'never sent to the page')
    }
    // the page posts the placeholders back unchanged: the sealed values are kept; a new literal replaces its slot
    const same = parse(ctx, { args: a.args }, a)
    assert.deepEqual(same.secrets, a.secrets)
    const edit = parse(ctx, { args: ['mcp-remote', '--token', 'newsecret-value-1'] }, a)
    assert.deepEqual(Object.keys(edit.secrets!), ['TABS_SECRET_1'])
    // the session gets the real values
    store(ctx).put({ ...a, approvedSig: signature(a) })
    store(ctx).put({ ...u, approvedSig: signature(u) })
    const got = sessionServers(ctx, { id: 's' }).servers
    assert.deepEqual((got.docs as Extract<Wire, { type: 'stdio' }>).args, ['mcp-remote', '--header', 'Authorization: Bearer sk-live-aaaaaaaaaaaaaaaaaaaa', '--token', 'hunter2hunter2'])
    assert.equal((got.web as Extract<Wire, { type: 'http' }>).url, 'https://host.example/mcp?key=abc123&x=1')
    // references to the login shell and ordinary text are not secrets
    assert.equal(parse(ctx, { name: 'p', type: 'stdio', command: 'x', args: ['--token', '${T}', '--region=eu', '--out', '/tmp/a'] }).secrets, undefined)
  } finally { m.cleanup() }
})

test('lift: --pat/--pw/--jwt flags, #token= fragments and encoded names are sealed; --key-file is not', () => {
  const put = (v: string) => `<${v.length}>`
  assert.deepEqual(liftArgs(['--pat', 'abcdef', '--pw=hunter2', '--jwt', 'eyJx', '--key-file', '/p/k.pem', '--path', '/x', '--key-file=/p/k.pem'], put), ['--pat', '<6>', '--pw=<7>', '--jwt', '<4>', '--key-file', '/p/k.pem', '--path', '/x', '--key-file=/p/k.pem'])
  assert.equal(liftUrl('https://h.example/cb#token=abc123', put), 'https://h.example/cb#token=<6>')
  assert.equal(liftUrl('https://h.example/x?api%5Fkey=abc123', put), 'https://h.example/x?api%5Fkey=<6>')
})
