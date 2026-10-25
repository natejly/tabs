import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { groupApps, mcpUrlError, outboxLabel, pillOf, runOAuth, suggestionText } from '../renderer/src/lib/apps'

const row = (o: Partial<AppRow>): AppRow => ({ id: 'x', name: 'X', icon: 'x', description: '', kind: 'builtin', state: 'ready', usedBy: ['a'], tools: [], version: '1', enabledGlobally: true, ...o })

test('groupApps splits by kind and keeps order', () => {
  const g = groupApps([row({ id: 'a', kind: 'mcp' }), row({ id: 'b', kind: 'account' }), row({ id: 'c' }), row({ id: 'd', kind: 'mcp' }), row({ id: 'e', app: true })])
  assert.deepEqual([g.accounts, g.mcp, g.builtin].map((l) => l.map((r) => r.id)), [['b', 'e'], ['a', 'd'], ['c']])
})

test('pillOf: no pill when ready, Connect, Error, Review changes, Off', () => {
  assert.equal(pillOf(row({})).label, '')
  assert.equal(pillOf(row({ usedBy: [] })).label, 'Off')
  assert.equal(pillOf(row({ enabledGlobally: false })).label, 'Off')
  assert.equal(pillOf(row({ state: 'needs_connection', kind: 'account' })).label, 'Connect')
  assert.equal(pillOf(row({ state: 'needs_connection', kind: 'builtin' })).label, 'Connect')
  assert.equal(pillOf(row({ state: 'error' })).tone, 'bad')
  assert.equal(pillOf(row({ state: 'needs_review', kind: 'mcp' })).label, 'Review changes')
})

test('mcpUrlError: https required except localhost', () => {
  assert.equal(mcpUrlError('https://x.example/mcp'), null)
  assert.equal(mcpUrlError('http://localhost:3000/mcp'), null)
  assert.equal(mcpUrlError('http://127.0.0.1:3000'), null)
  assert.match(mcpUrlError('http://x.example/mcp')!, /https/)
  assert.match(mcpUrlError('nope')!, /valid/)
})

test('outboxLabel counts down while held', () => {
  const b = (o: object) => ({ kind: 'outbox', id: 'o', pluginId: 'g', summary: 'Email to X', dueAt: 100_000, status: 'held', ...o }) as never
  assert.equal(outboxLabel(b({}), 40_000), 'sends in 60 s')
  assert.equal(outboxLabel(b({}), 100_001), 'sending…')
  assert.equal(outboxLabel(b({ status: 'sent' }), 0), 'Sent')
  assert.equal(outboxLabel(b({ status: 'failed', error: 'no' }), 0), 'Failed: no')
  assert.equal(outboxLabel(b({ status: 'stale' }), 0), 'Not sent (server was offline)')
  assert.equal(outboxLabel(b({ status: 'cancelled' }), 0), 'Cancelled')
})

test('suggestionText is the expandable full text', () => {
  assert.equal(suggestionText({ kind: 'skill', name: 'n', description: 'd', body: 'BODY' }), 'BODY')
  assert.equal(suggestionText({ kind: 'agent', name: 'n', instructions: 'I' }), 'I')
  assert.match(suggestionText({ kind: 'routine', name: 'n', prompt: 'P', cron: '0 9 * * *' }), /P[\s\S]*0 9/)
  assert.equal(suggestionText({ kind: 'integration', pluginId: 'g' }), '')
})

test('runOAuth: listen, start with the redirect, open the url, finish with the callback', async () => {
  const calls: unknown[] = []
  await runOAuth({
    listen: async () => (calls.push('listen'), { redirectUri: 'http://127.0.0.1:9/callback' }),
    start: async (r) => (calls.push(['start', r]), { url: 'https://accounts.example/auth' }),
    open: async (u) => (calls.push(['open', u]), { code: 'c', state: 's' }),
    finish: async (c, s) => void calls.push(['finish', c, s]),
  })
  assert.deepEqual(calls, ['listen', ['start', 'http://127.0.0.1:9/callback'], ['open', 'https://accounts.example/auth'], ['finish', 'c', 's']])
})

test('runOAuth does not finish when sign-in fails', async () => {
  let finished = false
  await assert.rejects(runOAuth({
    listen: async () => ({ redirectUri: 'r' }), start: async () => ({ url: 'https://u' }),
    open: async () => { throw new Error('Sign-in timed out') }, finish: async () => { finished = true },
  }), /timed out/)
  assert.equal(finished, false)
})
