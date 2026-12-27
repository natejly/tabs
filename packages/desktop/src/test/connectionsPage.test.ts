import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { AppRow, IntegrationItem, RecommendedItem } from '@boathouse/protocol'
import { connectionApp, openCodingServerDialog, registerCodingServerDialog, splitConnections, suggestions } from '../renderer/src/lib/plugins'
import { MOVED_APP_VIEWS } from '../renderer/src/components/apps/viewsLib'
import { resolvePage } from '../renderer/src/lib/nav'

const row = (o: Partial<AppRow>): AppRow => ({ id: 'x', name: 'X', icon: 'x', description: '', kind: 'account', state: 'ready', usedBy: [], tools: [], version: '1', enabledGlobally: true, ...o })
const item = (id: string, o: Partial<IntegrationItem> = {}): IntegrationItem => ({ id, name: id, description: '', category: 'work', icon: 'plug', homepage: '', status: 'verified', state: 'available', ...o })

test('each service is listed once: connected or to add, never both', () => {
  const rows = [
    row({ id: 'google', state: 'needs_connection' }),
    row({ id: 'expired', state: 'needs_connection', account: { label: 'a@b.c' } }),
    row({ id: 'claude-code', app: true }),
    row({ id: 'mcp:notion', kind: 'mcp', integration: 'notion' }),
    row({ id: 'mcp:linear', kind: 'mcp', integration: 'linear', state: 'needs_connection' }), // placeholder
    row({ id: 'mcp:sentry', kind: 'mcp', name: 'mine' }), // added by hand under a catalog id
    row({ id: 'mcp:custom', kind: 'mcp' }),
  ]
  const s = splitConnections(rows, [item('notion', { state: 'connected' }), item('linear'), item('sentry')])
  assert.deepEqual(s.apps.map((r) => r.id), ['expired', 'claude-code', 'mcp:sentry', 'mcp:custom'])
  assert.deepEqual(s.addApps.map((r) => r.id), ['google'])
  assert.deepEqual(s.services.map((i) => i.id), ['notion'])
  assert.deepEqual(s.catalog.map((i) => i.id), ['linear'])
  // the catalog did not load: a connected service is still listed, a placeholder is not
  assert.deepEqual(splitConnections(rows, []).apps.map((r) => r.id).filter((id) => id === 'mcp:notion' || id === 'mcp:linear'), ['mcp:notion'])
  assert.deepEqual(splitConnections(rows, [item('linear')], 'linear').catalog.map((i) => i.id), ['linear'])
})

test('suggestions are tags on cards; plan sign-ins stay on Models', () => {
  const rec = (id: string, how: RecommendedItem['how']): RecommendedItem => ({ id, name: id, benefit: '', icon: 'x', how, available: true })
  const s = suggestions([
    rec('google', { kind: 'app', pluginId: 'google' }),
    rec('mcp-context7', { kind: 'navigate', target: 'settings:integrations/context7', label: 'Connect' }),
    rec('claude-plan', { kind: 'navigate', target: 'settings:models', label: 'Sign in' }),
    rec('mcp-github', { kind: 'mcp', url: 'https://example.com', note: '' }),
    rec('vault', { kind: 'navigate', target: 'settings:safety', label: 'Add a login' }),
  ])
  assert.equal(s.forApp('google')?.id, 'google')
  assert.equal(s.forService('context7')?.id, 'mcp-context7')
  assert.deepEqual(s.extra.map((r) => r.id), ['mcp-github', 'vault'])
})

test('the coding-session server dialog opens only while its section is on screen', () => {
  let n = 0
  const off = registerCodingServerDialog(() => n++)
  openCodingServerDialog(); off(); openCodingServerDialog()
  assert.equal(n, 1)
})

test('an app whose settings moved links to the page that has them now', () => {
  for (const [id, m] of Object.entries(MOVED_APP_VIEWS)) assert.ok(resolvePage(m.page), id)
  assert.equal(MOVED_APP_VIEWS['boathouse-browser']!.page, 'browser')
  assert.equal(MOVED_APP_VIEWS.notify!.page, 'notifications')
  assert.equal(MOVED_APP_VIEWS.backup!.page, 'data')
})

test('an app whose controls are a Settings section has one set of them: its own page links there', () => {
  const P = path.join(import.meta.dirname, '../renderer/src/plugins')
  const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '')
  const both = fs.readdirSync(P).flatMap((id) => {
    const view = /export const appView(?:: \w+)? = (\w+)/.exec(read(path.join(P, id, 'app.tsx')))?.[1]
    const block = read(path.join(P, id, 'settings.tsx')).split('\n').find((l) => (view && l.includes(`<${view} `)) || l.includes(`<AppViewBlock id="${id}"`))
    return block ? [[id, /page: '([\w/]+)'/.exec(block)![1]!] as const] : []
  })
  assert.ok(both.some(([id]) => id === 'cloudsync') && both.some(([id]) => id === 'librarybackup'), JSON.stringify(both))
  for (const [id, page] of both) assert.equal(MOVED_APP_VIEWS[id]?.page, page, id)
  // and what the server says about them names the section, not the app's page
  for (const id of Object.keys(MOVED_APP_VIEWS)) assert.doesNotMatch(read(path.join(import.meta.dirname, '../../../server/src/plugins', id, 'index.ts')), /this app\\?'s page/, id)
})

test('Settings search opens the app a Connections row is drawn on', () => {
  assert.equal(connectionApp('apps.view.google'), 'google')
  for (const id of ['apps.list', 'tools.share', 'apps.library-backup']) assert.equal(connectionApp(id), '')
})
