import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeCaps } from '@boathouse/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CcOptionsToggle, CcStartOptions, ccLines, ccPicks, checkCc, EMPTY_CC, isAbsPath, parseEnv, toCcOptions, type CcForm as Form } from '../renderer/src/components/CcStartOptions'
import { codeApi } from '../renderer/src/plugins/claude-code/api'
import { canPurge, deleteSession, deleteUrl } from '../renderer/src/plugins/claude-code/sessions/deleteSession'
import { continueLatestReq } from '../renderer/src/plugins/claude-code/sessions/ImportPane'

// req() reads the server connection from the preload bridge when called: a stub (set after the imports, which must not see a window) records what the delete and start send.
const g = globalThis as Record<string, unknown>
g.window = { desktop: { getServerConnection: async () => ({ url: 'http://127.0.0.1:1', token: 't' }), environment: { platform: 'darwin' } } }
const calls: { url: string; method?: string; body: unknown }[] = []
g.fetch = async (url: string, init: { method?: string; body?: string }) => { calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined }); return new Response(JSON.stringify(url.endsWith('/sessions') ? { id: 'n1', agentId: 'b1', title: 'Continue' } : { ok: true }), { status: 200 }) }

const form = (o: Partial<Form>): Form => ({ ...EMPTY_CC, ...o })
const cc = (o: Partial<Form>) => toCcOptions(form(o))
const CAPS: CodeCaps = {
  from: 'probe', at: 1,
  models: [{ id: 'default', label: 'Default (recommended)' }, { id: 'claude-haiku-4-5', label: 'Haiku 4.5' }],
  agents: [{ name: 'reviewer', description: 'Reviews diffs' }, { name: 'bad name!' }],
  outputStyles: ['default', 'Explanatory', 'Learning'],
  tools: ['Read', 'Bash', 'mcp__github__search'],
}
const html = (o: Partial<Parameters<typeof CcStartOptions>[0]> = {}) => renderToStaticMarkup(createElement(CcStartOptions, { id: 'cco', value: EMPTY_CC, onChange: () => undefined, caps: CAPS, errors: {}, ...o }))
const has = (h: string, label: string) => h.includes(`aria-label="${label}"`)

test('toCcOptions: nothing set sends nothing', () => {
  assert.equal(toCcOptions(EMPTY_CC), undefined)
  // blank text, whitespace lines, the default mode and unset selects are all "nothing"
  assert.equal(cc({ mode: 'default', thinking: '', deny: '  \n \n', sysText: '   ', addDirs: '\n', env: '# only a comment\n', maxTurns: ' ', budget: '', autocompact: '' }), undefined)
})

test('toCcOptions: every field maps to its CodeCcOptions key, trimmed and parsed', () => {
  assert.deepEqual(cc({ mode: 'plan' }), { mode: 'plan' })
  assert.deepEqual(cc({ mode: 'acceptEdits' }), { mode: 'acceptEdits' })
  assert.deepEqual(cc({ thinking: 'adaptive' }), { thinking: { type: 'adaptive' } })
  assert.deepEqual(cc({ thinking: 'off' }), { thinking: { type: 'disabled' } })
  assert.deepEqual(cc({ thinking: '4096' }), { thinking: { type: 'enabled', budgetTokens: 4096 } })
  assert.deepEqual(cc({ thinking: '16384' }), { thinking: { type: 'enabled', budgetTokens: 16384 } })
  assert.deepEqual(cc({ thinking: '32768' }), { thinking: { type: 'enabled', budgetTokens: 32768 } })
  assert.deepEqual(cc({ fallbackModel: ' claude-haiku-4-5 ' }), { fallbackModel: 'claude-haiku-4-5' })
  assert.deepEqual(cc({ agent: 'reviewer' }), { agent: 'reviewer' })
  assert.deepEqual(cc({ outputStyle: 'Explanatory' }), { outputStyle: 'Explanatory' })
  assert.deepEqual(cc({ tools: ['Read', 'Bash', 'Read'] }), { tools: ['Read', 'Bash'] })
  assert.deepEqual(cc({ deny: ' Bash(rm -rf *) \n\nWebFetch\nWebFetch\n' }), { disallowedTools: ['Bash(rm -rf *)', 'WebFetch'] })
  assert.deepEqual(cc({ sysText: '  Be brief.  ' }), { systemPrompt: { mode: 'append', text: 'Be brief.' } })
  assert.deepEqual(cc({ sysMode: 'replace', sysText: 'You are a reviewer.' }), { systemPrompt: { mode: 'replace', text: 'You are a reviewer.' } })
  assert.equal(cc({ sysMode: 'replace' }), undefined, 'Replace with no text replaces nothing')
  assert.deepEqual(cc({ addDirs: '/srv/a\n  /srv/b  \n\n/srv/a' }), { addDirs: ['/srv/a', '/srv/b'] })
  assert.deepEqual(cc({ pluginDirs: '/p/one\n/p/two.zip' }), { pluginDirs: ['/p/one', '/p/two.zip'] })
  assert.deepEqual(cc({ env: 'FOO=bar\n  BAZ = qux  \n# note\n\nEMPTY=\nURL=a=b' }), { env: { FOO: 'bar', BAZ: 'qux', EMPTY: '', URL: 'a=b' } })
  assert.deepEqual(cc({ mcpConfig: ' /x/mcp.json ' }), { mcpConfig: '/x/mcp.json' })
  assert.deepEqual(cc({ settings: '/x/settings.json' }), { settings: '/x/settings.json' })
  assert.deepEqual(cc({ settingSources: ['local', 'user'] }), { settingSources: ['user', 'local'] }, 'in Claude Code order')
  assert.deepEqual(cc({ maxTurns: ' 12 ' }), { maxTurns: 12 })
  assert.deepEqual(cc({ budget: '2.5' }), { maxBudgetUsd: 2.5 })
  assert.deepEqual(cc({ autocompact: 'auto' }), { autocompact: 'auto' })
  for (const k of ['sandbox', 'bare', 'restricted', 'safeMode', 'disableSlashCommands', 'brief', 'promptSuggestions', 'forwardSubagentText', 'debug', 'strictMcp', 'continueLatest'] as const) {
    assert.deepEqual(cc({ [k]: true }), { [k]: true }, k)
    assert.equal(cc({ [k]: false }), undefined, k)
  }
})

test('toCcOptions: a full form', () => {
  assert.deepEqual(cc({ mode: 'dontAsk', thinking: '16384', fallbackModel: 'claude-haiku-4-5', agent: 'reviewer', outputStyle: 'Learning', tools: ['Read'], deny: 'Bash(git push *)', sysText: 'Terse.', addDirs: '/a', pluginDirs: '/p', env: 'A=1', mcpConfig: '/m.json', settings: '/s.json', settingSources: ['project'], maxTurns: '5', budget: '3', autocompact: 'auto', sandbox: true, strictMcp: true }), {
    mode: 'dontAsk', thinking: { type: 'enabled', budgetTokens: 16384 }, fallbackModel: 'claude-haiku-4-5', agent: 'reviewer', outputStyle: 'Learning', tools: ['Read'], disallowedTools: ['Bash(git push *)'], systemPrompt: { mode: 'append', text: 'Terse.' },
    addDirs: ['/a'], pluginDirs: ['/p'], env: { A: '1' }, mcpConfig: '/m.json', settings: '/s.json', settingSources: ['project'], maxTurns: 5, maxBudgetUsd: 3, autocompact: 'auto', sandbox: true, strictMcp: true,
  })
})

test('line helpers: trimmed unique lines, NAME=value parsing, absolute paths', () => {
  assert.deepEqual(ccLines(' a \r\nb\n\na'), ['a', 'b'])
  assert.deepEqual(parseEnv('OK=1\nnope\n=x'), { vars: { OK: '1' }, bad: ['nope', '=x'] })
  for (const p of ['/Users/me/x', 'C:\\work', 'D:/work', '\\\\server\\share']) assert.equal(isAbsPath(p), true, p)
  for (const p of ['work/x', './x', '~/x', 'C:work']) assert.equal(isAbsPath(p), false, p)
})

test('checkCc: the rules the server checks show before sending', () => {
  assert.deepEqual(checkCc(EMPTY_CC), {})
  assert.deepEqual(checkCc(form({ addDirs: '/ok\nC:\\Users\\me', pluginDirs: '/p', mcpConfig: '/m.json', settings: '/s.json', env: 'MY_FLAG=1\nDEBUG_LEVEL=2', maxTurns: '1000', budget: '0.5', deny: 'Bash(rm -rf *)' })), {})
  // paths
  assert.match(checkCc(form({ addDirs: '/ok\nrelative/dir' })).addDirs!, /Not an absolute path: relative\/dir/)
  assert.match(checkCc(form({ addDirs: '~/code' })).addDirs!, /not ~/)
  assert.match(checkCc(form({ addDirs: Array.from({ length: 11 }, (_, i) => `/d${i}`).join('\n') })).addDirs!, /At most 10/)
  assert.match(checkCc(form({ pluginDirs: 'plugins' })).pluginDirs!, /absolute/)
  assert.match(checkCc(form({ mcpConfig: 'mcp.json' })).mcpConfig!, /absolute/)
  assert.match(checkCc(form({ settings: './settings.json' })).settings!, /absolute/)
  // env: shape, names, credentials and Tabs's own
  assert.match(checkCc(form({ env: 'FOO' })).env!, /NAME=value: FOO/)
  assert.match(checkCc(form({ env: 'foo=1' })).env!, /capital letters/)
  assert.match(checkCc(form({ env: 'OPENAI_API_KEY=sk' })).env!, /vault/)
  assert.match(checkCc(form({ env: 'GH_TOKEN=x' })).env!, /vault/)
  assert.match(checkCc(form({ env: 'DB_PASSWORD=x' })).env!, /vault/)
  assert.match(checkCc(form({ env: 'PATH=/bin' })).env!, /set by Tabs/)
  assert.match(checkCc(form({ env: 'ANTHROPIC_BASE_URL=x' })).env!, /set by Tabs/)
  assert.match(checkCc(form({ env: 'BOATHOUSE_PORT=1' })).env!, /set by Tabs/)
  assert.match(checkCc(form({ env: `BIG=${'x'.repeat(4001)}` })).env!, /too long/)
  // numbers
  for (const v of ['0', '1.5', '1001', '-3', 'x']) assert.ok(checkCc(form({ maxTurns: v })).maxTurns, `max turns ${v}`)
  for (const v of ['0', '-1', '1000.5', 'x']) assert.ok(checkCc(form({ budget: v })).budget, `budget ${v}`)
  // sizes
  assert.match(checkCc(form({ deny: Array.from({ length: 51 }, (_, i) => `Bash(x${i})`).join('\n') })).deny!, /At most 50/)
  assert.match(checkCc(form({ deny: `Bash(${'x'.repeat(200)})` })).deny!, /over 200/)
  assert.match(checkCc(form({ sysText: 'x'.repeat(20_001) })).sysText!, /20,000/)
})

test('ccPicks: the lists come from what Claude Code reported', () => {
  const p = ccPicks(CAPS)
  assert.deepEqual(p.models, [{ value: 'default', label: 'Default (recommended)' }, { value: 'claude-haiku-4-5', label: 'Haiku 4.5' }])
  assert.deepEqual(p.agents, [{ value: 'reviewer', label: 'reviewer' }], 'a name the server would refuse is not offered')
  assert.deepEqual(p.styles, [{ value: 'Explanatory', label: 'Explanatory' }, { value: 'Learning', label: 'Learning' }], '"default" is the unset choice')
  assert.deepEqual(p.tools, ['Read', 'Bash'], 'MCP tools come with their server, not --tools')
  assert.deepEqual(ccPicks({ from: 'probe', at: 1 }), { models: [], agents: [], styles: [], tools: null })
  assert.deepEqual(ccPicks(undefined), { models: [], agents: [], styles: [], tools: null })
})

test('CcStartOptions: selects for models, agents and output styles from the caps', () => {
  const h = html()
  for (const l of ['Mode', 'Thinking', 'Fallback model', 'Agent', 'Output style', 'Auto-compact', 'System prompt: append or replace']) assert.ok(has(h, l), l)
  assert.match(h, /Claude Code asks before edits and commands/, "the chosen mode's hint")
  assert.ok(h.includes('>Read<') && h.includes('>Bash<'), 'a checkbox per reported tool')
  assert.ok(!h.includes('mcp__github__search'))
  for (const l of ['Extra deny rules', 'Environment', 'Extra folders', 'Plugin folders', 'MCP config file', 'Settings file', 'Setting sources', 'Max turns', 'Budget (USD)']) assert.ok(h.includes(`>${l}<`), l)
  for (const l of ['Sandbox', 'Bare', 'Restricted', 'Safe mode', 'Disable slash commands', 'Brief (SendUserMessage)', 'Prompt suggestions', 'Subagent text', 'Debug log', 'Only listed MCP servers', 'Continue the most recent conversation']) assert.ok(h.includes(l), l)
  assert.match(h, /costs a model call per turn/)
  assert.match(h, /runs in the current checkout/)
  // a picked value reads as the caps' label, so the list really is the caps'
  const picked = html({ value: form({ fallbackModel: 'claude-haiku-4-5', agent: 'reviewer', outputStyle: 'Explanatory', mode: 'plan' }) })
  assert.match(picked, /Haiku 4\.5/)
  assert.match(picked, />reviewer</)
  assert.match(picked, />Explanatory</)
  assert.match(picked, />Plan mode</)
  assert.doesNotMatch(picked, /Unknown \(/)
})

test('CcStartOptions: loading, empty lists, no tool list, a long list and errors', () => {
  const loading = html({ caps: undefined })
  assert.ok(loading.includes('Loading…'))
  for (const l of ['Fallback model', 'Agent', 'Output style']) assert.match(loading, new RegExp(`aria-label="${l}"[^>]*disabled`), `${l} waits for the list`)
  const empty = html({ caps: { from: 'probe', at: 1, models: [], agents: [], outputStyles: [] } })
  for (const l of ['Fallback model', 'Agent', 'Output style']) assert.ok(!has(empty, l), `${l} is hidden with nothing to pick`)
  assert.ok(has(empty, 'Mode') && has(empty, 'Thinking'), 'the fixed lists stay')
  assert.match(empty, /appears once a session has run/)
  const failed = html({ caps: null, capsErr: 'Claude Code is not signed in' })
  assert.match(failed, /Could not read what Claude Code offers here: Claude Code is not signed in/)
  assert.ok(!has(failed, 'Fallback model'))
  const many = html({ caps: { ...CAPS, models: Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, label: `Model ${i}` })) } })
  assert.match(many, /<input[^>]*role="combobox"[^>]*aria-label="Fallback model"/, 'a searchable list past eight')
  const bad = html({ value: form({ env: 'GH_TOKEN=x' }), errors: checkCc(form({ env: 'GH_TOKEN=x' })) })
  assert.match(bad, /role="alert">GH_TOKEN: put secrets in the vault/)
  assert.match(bad, /aria-invalid="true"/)
})

test('CcOptionsToggle: closed by default look, count of what is set, a fix needed', () => {
  const t = (o: Partial<Parameters<typeof CcOptionsToggle>[0]>) => renderToStaticMarkup(createElement(CcOptionsToggle, { open: false, onToggle: () => undefined, form: EMPTY_CC, errors: {}, controls: 'cco', ...o }))
  const closed = t({})
  assert.match(closed, /aria-expanded="false"/)
  assert.ok(!closed.includes('aria-controls'), 'nothing to point at while closed')
  assert.match(closed, />Claude Code options</)
  assert.match(t({ open: true }), /aria-expanded="true"[^>]*aria-controls="cco"|aria-controls="cco"[^>]*aria-expanded="true"/)
  assert.match(t({ form: form({ mode: 'plan', sandbox: true }) }), /Claude Code options · 2 set/)
  assert.match(t({ errors: { env: 'x' } }), /needs a fix/)
})

test('Import: Continue the most recent conversation starts Claude Code in the checkout with continueLatest', async () => {
  assert.deepEqual(continueLatestReq('r1'), { repoId: 'r1', engine: 'claude-code', workspace: 'current', prompt: 'Continue.', cc: { continueLatest: true } })
  assert.deepEqual(continueLatestReq('r1', true), { repoId: 'r1', engine: 'claude-code', workspace: 'current', prompt: 'Continue.', cc: { continueLatest: true }, confirm: true }, 'the low-memory "start anyway"')
  calls.length = 0
  await codeApi.start(continueLatestReq('r1'))
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:1/api/claude-code/sessions', method: 'POST', body: continueLatestReq('r1') }])
})

test('Delete: purge only when asked, and only Claude Code has a transcript to purge', async () => {
  assert.equal(deleteUrl('s1'), '/api/claude-code/sessions/s1')
  assert.equal(deleteUrl('s1', false), '/api/claude-code/sessions/s1')
  assert.equal(deleteUrl('s1', true), '/api/claude-code/sessions/s1?purge=1')
  assert.equal(deleteUrl('a/b c', true), '/api/claude-code/sessions/a%2Fb%20c?purge=1')
  calls.length = 0
  await deleteSession('s1', true)
  await deleteSession('s2')
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [['DELETE', 'http://127.0.0.1:1/api/claude-code/sessions/s1?purge=1'], ['DELETE', 'http://127.0.0.1:1/api/claude-code/sessions/s2']])
  assert.equal(canPurge({}), true, 'a record from before engines is Claude Code')
  assert.equal(canPurge({ engine: 'claude-code' }), true)
  assert.equal(canPurge({ engine: 'codex' }), false)
})
