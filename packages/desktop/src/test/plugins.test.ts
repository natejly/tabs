import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppRow, PackageDiff, PackagePreview } from '@boathouse/protocol'
import { formatSize, groupPage, groupPlugins, groupSettingsApps, kindLabel, moreEntries, originLabel, reviewWarnings, summarizeDiff } from '../renderer/src/lib/plugins'

const row = (o: Partial<AppRow>): AppRow => ({ id: 'x', name: 'X', icon: 'x', description: '', kind: 'builtin', state: 'ready', usedBy: [], tools: [], version: '1', enabledGlobally: true, ...o })
const diff = (o: Partial<PackageDiff> = {}): PackageDiff => ({ added: [], removed: [], changed: [], guideChanged: false, skills: { added: [], removed: [] }, mcp: { added: [], removed: [], changed: [] }, ...o })
const preview = (o: Partial<PackagePreview> = {}): PackagePreview => ({ id: 'a', name: 'A', version: '1.0.0', description: '', icon: 'plug', sha256: 'f'.repeat(64), skills: [], mcp: [], files: [], ...o })

test('groupPlugins: built in (no accounts or MCP) and packages; search by name, description or id', () => {
  const rows = [row({ id: 'core', name: 'Core' }), row({ id: 'google', kind: 'account', name: 'Google' }), row({ id: 'code', name: 'Code', app: true }), row({ id: 'pkg:acme', name: 'Acme', description: 'Paper tools' }), row({ id: 'mcp:acme-papers', kind: 'mcp', name: 'Papers' })]
  const g = groupPlugins(rows)
  assert.deepEqual([g.builtin, g.packages].map((l) => l.map((r) => r.id)), [['core'], ['pkg:acme']])
  assert.deepEqual(groupPlugins(rows, 'paper').packages.map((r) => r.id), ['pkg:acme'])
  assert.equal(groupPlugins(rows, 'PAPERS').builtin.length, 0)
  assert.equal(groupPlugins(rows, 'nothing').builtin.length, 0)
  assert.deepEqual([kindLabel(rows[0]!), kindLabel(rows[3]!), kindLabel(rows[4]!)], ['Built in', 'Package', 'MCP'])
})

test('groupPlugins: a disabled built-in plugin (Code mode) stays listed so it can be turned on', () => {
  const g = groupPlugins([row({ id: 'code', name: 'Code mode', enabledGlobally: false })])
  assert.deepEqual(g.builtin.map((r) => r.id), ['code'])
})

test('groupSettingsApps: accounts vs MCP servers, packages excluded, search', () => {
  const rows = [row({ id: 'core' }), row({ id: 'google', kind: 'account', name: 'Google' }), row({ id: 'code', name: 'Code', app: true }), row({ id: 'pkg:acme', name: 'Acme' }), row({ id: 'mcp:acme-papers', kind: 'mcp', name: 'Papers' })]
  const g = groupSettingsApps(rows)
  assert.deepEqual([g.accounts, g.mcp].map((l) => l.map((r) => r.id)), [['google', 'code'], ['mcp:acme-papers']])
  assert.deepEqual(groupSettingsApps(rows, 'PAPERS').mcp.map((r) => r.id), ['mcp:acme-papers'])
  assert.equal(groupSettingsApps(rows, 'PAPERS').accounts.length, 0)
})

test('groupPage: Claude Code and Cursor are apps; off packages hide unless Dev mode; built-in plugins always show', () => {
  const rows = [row({ id: 'meetings' }), row({ id: 'claude-code', app: true }), row({ id: 'cursor', name: 'Cursor', icon: 'code', app: true }), row({ id: 'google', kind: 'account' }), row({ id: 'mcp:a', kind: 'mcp' }),
    row({ id: 'pkg:on' }), row({ id: 'pkg:off', enabledGlobally: false })]
  const ids = (l: AppRow[]) => l.map((r) => r.id)
  const off = groupPage(rows)
  assert.deepEqual([ids(off.apps), ids(off.plugins)], [['claude-code', 'cursor', 'google', 'mcp:a'], ['meetings', 'pkg:on']])
  assert.deepEqual(ids(groupPage(rows, '', true).plugins), ['meetings', 'pkg:on', 'pkg:off'])
  assert.deepEqual(ids(groupPage(rows, 'meet').plugins), ['meetings'])
})

test('moreEntries: installed plugins, then New bot and New crew', () => {
  const rows = [
    row({ id: 'meetings', name: 'Meetings' }),
    row({ id: 'memory', name: 'Memory' }),
    row({ id: 'google', kind: 'account', name: 'Google Workspace' }),
    row({ id: 'claude-code', name: 'Claude Code', app: true }),
    row({ id: 'pkg:on', name: 'Acme' }),
    row({ id: 'pkg:off', name: 'Offpack', enabledGlobally: false }),
  ]
  const labels = (q = '', dev = false) => moreEntries(rows, q, dev).map((e) => e.label)
  assert.deepEqual(labels(), ['Memory', 'New bot', 'New crew', 'Routines', 'New routine'])
  assert.deepEqual(labels('', true), ['Memory', 'New bot', 'New crew', 'Routines', 'New routine'])
  assert.deepEqual(labels('e', true).slice(0, 3), ['Meetings', 'Memory', 'Acme'])
  assert.ok(labels('off', true).includes('Offpack'))
  assert.deepEqual(moreEntries(rows, '', false, [{ id: 'voice', label: 'Voice' }]).map((e) => e.id), ['memory', 'new-bot', 'new-crew', 'routines', 'new-routine'])
  assert.deepEqual(moreEntries(rows, 'voi', false, [{ id: 'voice', label: 'Voice' }]).map((e) => e.id), ['voice'])
  assert.equal(moreEntries(rows).find((e) => e.id === 'memory')?.to, 'settings:memory')
  assert.equal(moreEntries([row({ id: 'voice', name: 'Voice' })], 'voi', false, [{ id: 'voice', label: 'Voice', to: 'settings:voice' }])[0]?.to, 'settings:voice') // the app row inherits the plugin's target
  assert.deepEqual(labels('meet'), ['Meetings'])
  assert.deepEqual(labels('new'), ['New bot', 'New crew', 'New routine'])
  assert.deepEqual(moreEntries([]).map((e) => e.id), ['new-bot', 'new-crew', 'routines', 'new-routine'])
  assert.equal(moreEntries(rows, 'meet').find((e) => e.pluginId === 'meetings')?.pluginId, 'meetings')
})

test('moreEntries: crews=false drops New crew', () => {
  assert.deepEqual(moreEntries([], '', false, [], false).map((e) => e.id), ['new-bot', 'routines', 'new-routine'])
  assert.deepEqual(moreEntries([], 'new', false, [], false).map((e) => e.id), ['new-bot', 'new-routine'])
})

test('summarizeDiff: callouts first (version, MCP URLs, skills, guide), then a file count', () => {
  const s = summarizeDiff(diff({
    version: { from: '1.0.0', to: '1.1.0' }, guideChanged: true, skills: { added: ['new-one'], removed: ['old'] },
    mcp: { added: [{ id: 'b', url: 'https://b.example/' }], removed: [{ id: 'c', url: 'https://c.example/' }], changed: [{ id: 'a', from: 'https://a.example/', to: 'https://evil.example/' }] },
    added: ['x.md'], removed: [], changed: [{ path: 'guide.md', patch: '' }, { path: 'y.md', patch: '' }],
  }))
  assert.deepEqual(s, [
    'Version 1.0.0 to 1.1.0.',
    'MCP server "a" now points at https://evil.example/ (it was https://a.example/).',
    'New MCP server "b" at https://b.example/.',
    'MCP server "c" was removed.',
    'New skill: new-one.',
    'Skill removed: old.',
    'The guide text your Bot is told changed.',
    '1 file added, 2 files changed.',
  ])
  assert.deepEqual(summarizeDiff(diff()), [])
})

test('reviewWarnings: plain-language warnings follow what the package carries', () => {
  assert.deepEqual(reviewWarnings(preview()), [])
  assert.deepEqual(reviewWarnings(preview({ guide: 'g' })), ['This package can change what your Bot is told to do.'])
  const w = reviewWarnings(preview({ skills: [{ name: 's', description: '', body: '', files: [] }], mcp: [{ id: 'p', name: 'P', url: 'https://p.example/', auth: 'none' }, { id: 'q', name: 'Q', url: 'https://q.example/', auth: 'none' }] }))
  assert.match(w[1]!, /2 servers .*leaves this computer/)
  const u = reviewWarnings(preview(), { upToDate: false, installedVersion: '1.0.0', diff: diff({ mcp: { added: [], removed: [], changed: [{ id: 'a', from: 'x', to: 'y' }] } }) })
  assert.equal(u.length, 2)
  assert.match(u[1]!, /keeps working/)
})

test('originLabel and formatSize', () => {
  assert.equal(originLabel({ kind: 'url', value: 'https://pkg.example/a.zip' }), 'pkg.example')
  assert.equal(originLabel({ kind: 'local', value: 'acme' }), 'your computer (acme)')
  assert.equal(originLabel({ kind: 'catalog', value: 'acme' }), 'the catalog (acme)')
  assert.deepEqual([formatSize(10), formatSize(2048), formatSize(3_000_000)], ['10 B', '2.0 KB', '2.9 MB'])
})
