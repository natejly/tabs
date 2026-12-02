import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CodeConfig, CodeSummary } from '@boathouse/protocol'
import { StaticAppProvider } from '../renderer/src/context'
import { CodeAppPage, codeAppStatus } from '../renderer/src/plugins/claude-code/CodeAppView'
import { DENY_RULES_MAX, parseDenyRules, ReposSettingsForm, SESSION_TERMINALS } from '../renderer/src/plugins/claude-code/ReposSettings'
import {
  AgentsView, argError, AuthView, authFacts, checkMcpConfig, ClaudeSetupCard, CliOutput, HealthView, McpView, mcpNameError, mcpRows, PluginsView,
  pluginScope, readAgents, readAuth, readMarketplaces, readPlugins, removeScope, safeLink,
} from '../renderer/src/plugins/claude-code/ClaudeSetupCard'

// React puts <!-- --> between adjacent text nodes; matching reads easier without them.
const html = (el: ReactElement, app: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(StaticAppProvider, { value: { agents: [], machines: [], devMode: false, ...app }, children: el })).replace(/<!-- -->/g, '')
const noop = () => {}
const no = async () => false
const CONFIG: CodeConfig = { repos: [], idleCloseMin: 30, auth: 'cli', interactive: false, denyRules: ['Bash(rm -rf *)', 'Read(./.env)'] }
const SUMMARY = { active: 2, queued: 1, waiting: 1 } as CodeSummary

test('the page shows the settings and Claude Code setup outside Dev mode; Dev mode changes only the status line', () => {
  const plain = html(createElement(CodeAppPage, { devMode: false, summary: SUMMARY }))
  assert.match(plain, /role="status" aria-label="Loading…"/, 'ReposSettings is mounted (loading its config)')
  assert.match(plain, /aria-label="Claude Code setup"/)
  assert.match(plain, /Your Bot starts Claude Code sessions from chat\./)
  assert.doesNotMatch(plain, /2 running/)
  const dev = html(createElement(CodeAppPage, { devMode: true, summary: SUMMARY }), { devMode: true })
  assert.match(dev, /2 running, 1 queued, 1 waiting for you/)
  assert.equal(dev.replace(codeAppStatus(true, SUMMARY), ''), plain.replace(codeAppStatus(false, SUMMARY), ''), 'nothing but the status line depends on Dev mode')
  assert.equal(codeAppStatus(true, null), 'Your Bot starts Claude Code sessions from chat.')
})

test('the settings form outside Dev mode: Session terminal, budget, CLI path and the deny rules all show', () => {
  const out = html(createElement(ReposSettingsForm, { config: CONFIG, reload: async () => {} }))
  for (const label of ['Session terminal', 'Budget per session (USD)', 'Claude CLI path', 'Max concurrent sessions', 'Sign in with', 'Codex tools', 'Default Bot for sessions started here', 'Extra deny rules', 'When a session wants to act']) assert.ok(out.includes(`>${label}</label>`), label)
  assert.match(out, /<option value="headless" selected="">Structured<\/option><option value="live">Live CLI<\/option>/)
  assert.doesNotMatch(out, /\(Dev mode\)/)
  assert.match(out, /<textarea[^>]*>Bash\(rm -rf \*\)\nRead\(\.\/\.env\)<\/textarea>/)
  const live = html(createElement(ReposSettingsForm, { config: { ...CONFIG, interactive: true }, reload: async () => {} }))
  assert.match(live, /<option value="live" selected="">Live CLI<\/option>/)
})

test('the Session terminal hint says what each choice does', () => {
  assert.deepEqual(SESSION_TERMINALS.map((t) => [t.value, t.label]), [['headless', 'Structured'], ['live', 'Live CLI']])
  const out = html(createElement(ReposSettingsForm, { config: CONFIG, reload: async () => {} }))
  assert.ok(out.includes('Structured: Tabs drives Claude Code directly and shows its output in the session tab.'))
  assert.ok(out.includes('Live CLI: the real claude TUI in a terminal you can watch and type into. Claude Code approvals still come to your Tabs cards, and each finished turn reports.'))
})

test('deny rules: one per line, trimmed, blanks and repeats dropped, at most 50', () => {
  assert.deepEqual(parseDenyRules(''), [])
  assert.deepEqual(parseDenyRules('  Bash(rm -rf *)  \r\n\n   \nRead(./.env)\nBash(rm -rf *)'), ['Bash(rm -rf *)', 'Read(./.env)'])
  const many = Array.from({ length: 60 }, (_, i) => `Bash(cmd${i})`).join('\n')
  assert.equal(DENY_RULES_MAX, 50)
  assert.deepEqual(parseDenyRules(many), Array.from({ length: 50 }, (_, i) => `Bash(cmd${i})`))
})

test('the setup card: five collapsed parts, nothing loaded until one opens', () => {
  const out = html(createElement(ClaudeSetupCard))
  assert.match(out, /<h3 class="code-group">Claude Code setup<\/h3>/)
  assert.deepEqual([...out.matchAll(/<details class="card"><summary>([^<]+)<\/summary><\/details>/g)].map((m) => m[1]), ['MCP servers', 'Plugins', 'Background sessions', 'Health', 'Sign-in'])
  assert.doesNotMatch(out, /skeleton|open=""/i)
})

test('MCP rows: status words and tones, scope, error or tool count; junk dropped', () => {
  assert.deepEqual(mcpRows([
    { name: 'github', status: 'connected', scope: 'user', tools: 3 },
    { name: 'linear', status: 'needs-auth', scope: 'project', error: 'Sign in required' },
    { name: 'one', status: 'connected', tools: 1 },
    { name: 'odd', status: 'weird' },
    { status: 'failed' }, null, 'x', 7,
  ]), [
    { name: 'github', status: 'connected', label: 'Connected', tone: 'ok', scope: 'user', detail: '3 tools' },
    { name: 'linear', status: 'needs-auth', label: 'Needs sign-in', tone: 'warn', scope: 'project', detail: 'Sign in required' },
    { name: 'one', status: 'connected', label: 'Connected', tone: 'ok', detail: '1 tool' },
    { name: 'odd', status: 'weird', label: 'Weird', tone: '' },
  ])
  assert.deepEqual(mcpRows(undefined), [])
  assert.deepEqual(mcpRows({ servers: [{ name: 'a', status: 'failed' }] }), [{ name: 'a', status: 'failed', label: 'Failed', tone: 'bad' }])
  assert.equal(removeScope('user'), 'user'); assert.equal(removeScope('dynamic'), ''); assert.equal(removeScope(undefined), '')
})

test('MCP view: rows with Sign in, Sign out and a scoped Remove, the raw listing collapsed, the Add form', () => {
  const acts = { remove: noop, login: noop, logout: noop, add: no }
  const rows = mcpRows([{ name: 'github', status: 'connected', scope: 'user', tools: 3 }, { name: 'linear', status: 'needs-auth', scope: 'project' }])
  const out = html(createElement(McpView, { rows, listing: 'github: npx github-mcp - ✓ Connected', folders: [{ value: '', label: 'Home folder' }, { value: 'r1', label: 'tabs' }], folder: '', onFolder: noop, busy: null, acts }))
  assert.match(out, /aria-label="MCP server github"/); assert.match(out, /aria-label="MCP server linear"/)
  assert.match(out, /class="badge ok">Connected</); assert.match(out, /class="badge warn">Needs sign-in</)
  assert.match(out, /3 tools/)
  assert.equal((out.match(/>Sign in</g) ?? []).length, 2); assert.equal((out.match(/>Sign out</g) ?? []).length, 2); assert.equal((out.match(/>Remove</g) ?? []).length, 2)
  assert.match(out, /aria-label="Scope to remove github from"/)
  assert.match(out, /<details class="code-drawer"><summary>What claude mcp list says<\/summary><pre>github: npx github-mcp - ✓ Connected<\/pre><\/details>/)
  for (const label of ['Folder', 'Name', 'Scope', 'Config (JSON)']) assert.ok(out.includes(`>${label}</label>`), label)
  assert.match(out, /aria-label="Add an MCP server"/)
  const empty = html(createElement(McpView, { rows: [], folders: [{ value: '', label: 'Home folder' }], folder: '', onFolder: noop, busy: null, acts, error: 'probe timed out' }))
  assert.match(empty, /No MCP servers\./); assert.match(empty, /probe timed out/)
  assert.ok(!empty.includes('>Folder</label>'), 'no folder choice with only the home folder')
  assert.doesNotMatch(empty, /code-drawer/)
})

test('MCP config JSON is checked on the client', () => {
  const bad = (s: string) => { const r = checkMcpConfig(s); assert.equal(r.ok, false, s); return r.ok ? '' : r.error }
  assert.match(bad(''), /Paste/)
  assert.match(bad('{"command": '), /^Not valid JSON/)
  assert.match(bad('[1, 2]'), /JSON object/)
  assert.match(bad('"npx"'), /JSON object/)
  assert.match(bad('{"args": ["x"]}'), /"command".*"url"/)
  assert.match(bad('{"command": "npx", "args": "-y x"}'), /"args" must be a list of strings/)
  assert.match(bad('{"command": "npx", "env": {"A": 1}}'), /"env" must map names to strings/)
  assert.match(bad('{"type": "http", "url": "https://x.dev/mcp", "headers": ["a"]}'), /"headers"/)
  assert.match(bad('{"mcpServers": {"a": {"command": "x"}, "b": {"command": "y"}}}'), /one server/)
  assert.deepEqual(checkMcpConfig('{"command": "npx", "args": ["-y", "srv"], "env": {"TOKEN": "t"}}'), { ok: true, config: { command: 'npx', args: ['-y', 'srv'], env: { TOKEN: 't' } } })
  assert.deepEqual(checkMcpConfig('{"type": "http", "url": "https://x.dev/mcp"}'), { ok: true, config: { type: 'http', url: 'https://x.dev/mcp' } })
  assert.deepEqual(checkMcpConfig('{"mcpServers": {"gh": {"command": "gh-mcp"}}}'), { ok: true, config: { command: 'gh-mcp' }, name: 'gh' })
  assert.equal(mcpNameError('github'), null); assert.equal(mcpNameError('my.server@v2:x_y-z'), null)
  assert.ok(mcpNameError('')); assert.ok(mcpNameError('has space')); assert.ok(mcpNameError('-flag')); assert.ok(mcpNameError('a/b')); assert.ok(mcpNameError('x'.repeat(101)))
})

test('plugins: the CLI list (id name@marketplace), a map and a wrapper all read; "unknown" versions hidden', () => {
  const live = [
    { id: 'sync-thing@acme', version: '0.2.2', scope: 'synced', enabled: true, installPath: '/p' },
    { id: 'review@claude-plugins-official', version: 'unknown', scope: 'user', enabled: false, installPath: '/q' },
  ]
  assert.deepEqual(readPlugins(live), [
    { id: 'sync-thing@acme', name: 'sync-thing', marketplace: 'acme', version: '0.2.2', scope: 'synced', enabled: true },
    { id: 'review@claude-plugins-official', name: 'review', marketplace: 'claude-plugins-official', scope: 'user', enabled: false },
  ])
  assert.deepEqual(readPlugins({ plugins: [{ name: 'fmt', marketplace: 'm', disabled: true }] }), [{ id: 'fmt@m', name: 'fmt', marketplace: 'm', enabled: false }])
  assert.deepEqual(readPlugins({ 'a@b': true, 'c@d': { version: '1.0.0' } }), [{ id: 'a@b', name: 'a', marketplace: 'b', enabled: true }, { id: 'c@d', name: 'c', marketplace: 'd', version: '1.0.0', enabled: null }])
  assert.deepEqual(readPlugins(['bare']), [{ id: 'bare', name: 'bare', enabled: null }])
  for (const junk of [null, undefined, 'x', 3, [null, 4, {}]]) assert.deepEqual(readPlugins(junk), [], String(junk))
  assert.equal(pluginScope('user'), 'user'); assert.equal(pluginScope('synced'), undefined); assert.equal(pluginScope(undefined), undefined)
})

test('marketplaces: the CLI list and a map with a nested source both read', () => {
  assert.deepEqual(readMarketplaces([{ name: 'official', source: 'github', repo: 'anthropics/claude-plugins', installLocation: '/x' }, { name: 'local', source: 'directory', path: '/src/m' }, { source: 'git' }]),
    [{ name: 'official', source: 'anthropics/claude-plugins' }, { name: 'local', source: '/src/m' }])
  assert.deepEqual(readMarketplaces({ acme: { source: { source: 'git', url: 'https://git.acme.dev/m.git' } }, bare: {} }), [{ name: 'acme', source: 'https://git.acme.dev/m.git' }, { name: 'bare' }])
  assert.deepEqual(readMarketplaces({ marketplaces: [{ name: 'm', source: 'url', url: 'https://m.dev/market.json' }] }), [{ name: 'm', source: 'https://m.dev/market.json' }])
  assert.deepEqual(readMarketplaces(null), [])
  assert.equal(argError('a@b', 'a plugin'), null); assert.ok(argError('', 'a plugin')); assert.ok(argError('a b', 'a plugin')); assert.ok(argError('--force', 'a plugin'))
})

test('plugins view: toggles by state, Update and Uninstall, Install field, marketplaces with Remove and Add', () => {
  const plugins = readPlugins([{ id: 'on@m', version: '1.2.0', scope: 'user', enabled: true }, { id: 'off@m', scope: 'project', enabled: false }, { id: 'maybe@m' }])
  const acts = { act: noop, install: no, addMarket: no, removeMarket: noop }
  const out = html(createElement(PluginsView, { plugins, markets: [{ name: 'm', source: 'owner/repo' }], busy: null, acts }))
  const row = (id: string) => out.slice(out.indexOf(`aria-label="Plugin ${id}"`), out.indexOf('</li>', out.indexOf(`aria-label="Plugin ${id}"`)))
  assert.match(row('on@m'), /badge ok">Enabled</); assert.match(row('on@m'), />Disable</); assert.doesNotMatch(row('on@m'), />Enable</); assert.match(row('on@m'), /1\.2\.0/)
  assert.match(row('off@m'), />Disabled</); assert.match(row('off@m'), />Enable</); assert.doesNotMatch(row('off@m'), />Disable</)
  assert.match(row('maybe@m'), />Enable</); assert.match(row('maybe@m'), />Disable</); assert.doesNotMatch(row('maybe@m'), /badge/)
  for (const id of ['on@m', 'off@m', 'maybe@m']) { assert.match(row(id), />Update</); assert.match(row(id), />Uninstall</) }
  assert.ok(out.includes('>Install a plugin</label>')); assert.match(out, /placeholder="plugin@marketplace"/)
  assert.match(out, /aria-label="Marketplace m"/); assert.match(out, /owner\/repo/); assert.ok(out.includes('>Add a marketplace</label>'))
  const none = html(createElement(PluginsView, { plugins: [], markets: [], busy: null, acts }))
  assert.match(none, /No plugins installed\./); assert.match(none, /No marketplaces\./)
})

test('background sessions: the CLI list and older shapes read; the view lists them with Logs, Stop, Respawn and Remove', () => {
  const t = 1_790_000_000_000
  const agents = readAgents([
    { pid: 11, cwd: '/home/me/app', kind: 'interactive', startedAt: t, sessionId: '0f7c-uuid', name: 'fix login', status: 'busy' },
    { id: 'old-1', state: 'waiting', startedAt: '2026-11-30T10:00:00Z' },
    { sessionId: 's2', startedAt: 1_790_000_000 },
    { cwd: '/nowhere' }, null, 'x',
  ])
  assert.deepEqual(agents, [
    { id: '0f7c-uuid', name: 'fix login', cwd: '/home/me/app', status: 'busy', kind: 'interactive', pid: 11, startedAt: t },
    { id: 'old-1', status: 'waiting', startedAt: Date.parse('2026-11-30T10:00:00Z') },
    { id: 's2', startedAt: t },
  ])
  assert.deepEqual(readAgents({ agents: [{ id: 'w' }] }), [{ id: 'w' }])
  assert.deepEqual(readAgents(undefined), [])
  const out = html(createElement(AgentsView, { agents, busy: null, now: t + 5 * 60_000, onAct: noop }))
  assert.match(out, /aria-label="Background session fix login"/); assert.match(out, /badge info">Working</); assert.match(out, /\/home\/me\/app/); assert.match(out, /started 5 m ago/)
  assert.match(out, /badge warn">Waiting for you</); assert.match(out, /aria-label="Background session old-1"/)
  for (const b of ['Logs', 'Stop', 'Respawn', 'Remove']) assert.equal((out.match(new RegExp(`>${b}<`, 'g')) ?? []).length, 3, b)
  assert.match(html(createElement(AgentsView, { agents: [], busy: null, now: t, onAct: noop })), /No background sessions\./)
})

test('health: Run doctor, then its output in a scrollable pre', () => {
  assert.match(html(createElement(HealthView, { result: null, busy: false, onRun: noop })), />Run doctor</)
  const ok = html(createElement(HealthView, { result: { ok: true, output: 'Diagnostics\n └ Currently running: native (2.1.332)' }, busy: false, onRun: noop }))
  assert.match(ok, /badge ok">No problems found</); assert.match(ok, /<pre class="code-out" aria-label="Doctor output">Diagnostics\n └ Currently running/)
  assert.match(html(createElement(HealthView, { result: { ok: false, output: 'x' }, busy: false, onRun: noop })), /badge warn">Doctor found problems</)
})

test('sign-in: the CLI status reads defensively; the view shows the account, Sign out and the token setup', () => {
  const live = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'me@x.dev', orgId: 'o', orgName: 'Me', subscriptionType: 'max', planTier: 'max_20x', loginExpiresAt: '2027-01-01T00:00:00.000Z' }
  const a = readAuth(live)
  assert.deepEqual(a, { loggedIn: true, email: 'me@x.dev', org: 'Me', plan: 'max_20x', method: 'claude.ai', provider: 'firstParty', expires: '2027-01-01T00:00:00.000Z' })
  const facts = Object.fromEntries(authFacts(a))
  assert.equal(facts.Account, 'me@x.dev'); assert.equal(facts.Plan, 'Max 20x'); assert.equal(facts['Signed in with'], 'claude.ai'); assert.ok(facts['Login expires'])
  assert.equal(facts['API provider'], undefined, 'the default provider is not worth a line')
  assert.equal(Object.fromEntries(authFacts(readAuth({ loggedIn: true, apiProvider: 'bedrock' })))['API provider'], 'bedrock')
  assert.deepEqual(readAuth({ account: { emailAddress: 'a@b.c', organizationName: 'Org' }, subscriptionType: 'pro' }), { loggedIn: null, email: 'a@b.c', org: 'Org', plan: 'pro' })
  for (const junk of [null, 'x', [], 4]) assert.deepEqual(readAuth(junk), { loggedIn: null })
  assert.deepEqual(authFacts({ loggedIn: false }), [])
  const out = html(createElement(AuthView, { info: a, busy: null, onLogout: noop, onToken: noop }))
  assert.match(out, /badge ok">Signed in</); assert.match(out, /me@x\.dev/); assert.match(out, /Max 20x/); assert.match(out, />Sign out</); assert.match(out, />Set up a long-lived token</)
  const off = html(createElement(AuthView, { info: { loggedIn: false }, busy: null, onLogout: noop, onToken: noop }))
  assert.match(off, /badge warn">Not signed in</); assert.doesNotMatch(off, />Sign out</); assert.match(off, />Set up a long-lived token</)
})

test('CLI output: a web link becomes an Open button, the output a scrollable pre', () => {
  const out = html(createElement(CliOutput, { r: { title: 'Sign in to linear', text: 'Opening https://mcp.linear.app/authorize?x=1', url: 'https://mcp.linear.app/authorize?x=1' } }))
  assert.match(out, /aria-label="Sign in to linear"/); assert.match(out, />Open sign-in page</); assert.match(out, /mcp\.linear\.app/); assert.match(out, /<pre class="code-out">Opening https/)
  assert.doesNotMatch(html(createElement(CliOutput, { r: { title: 't', text: 'x', url: 'javascript:alert(1)' } })), /Open sign-in page/)
  assert.equal(html(createElement(CliOutput, { r: null })), '')
  assert.equal(safeLink('https://a.dev/x'), 'https://a.dev/x'); assert.equal(safeLink('file:///etc/passwd'), undefined); assert.equal(safeLink('https://a.dev/x y'), undefined); assert.equal(safeLink(undefined), undefined)
})
