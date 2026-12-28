// The session list is read every few seconds by every window and linked computer: a row carries what a list shows, the single-session route the whole record.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { CodeCaps } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { rows as devices, sha } from '../devices/index.js'
import { newRec } from './fakesdk.js'
import type { PeerRow } from './peers.js'
import { listRow, sessions, type Rec } from './store.js'

const caps: CodeCaps = {
  from: 'session', at: 1, version: '2.0.0', tools: Array.from({ length: 60 }, (_, i) => `mcp__server__tool_${i}`), skills: Array.from({ length: 40 }, (_, i) => `skill-${i}`),
  commands: Array.from({ length: 80 }, (_, i) => ({ name: `command-${i}`, description: 'What this command does, in a sentence of ordinary length.' })),
}
/** Everything a record can hold that no list shows. */
const heavy: Partial<Rec> = {
  caps, agentCommands: [{ name: 'plan', description: 'd'.repeat(300) }] as never, agentOptions: [{ id: 'model', name: 'Model', kind: 'model', current: 'a', values: [{ id: 'a', label: 'A' }] }],
  outputSchema: { type: 'object', description: 's'.repeat(2000) }, cc: { systemPrompt: { mode: 'append', text: 'y'.repeat(4000) } },
  lastText: 'the last words '.repeat(100), lastBrief: 'the brief '.repeat(80), suggestion: 'Try the next step', statusLine: 'opus | 12%',
  tasks: Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, description: 'A background job', status: 'completed', at: 1 })),
  goal: { text: 'g'.repeat(2000), native: true, setAt: 1 }, lastGoal: { text: 'g'.repeat(2000), native: true, setAt: 1 },
  context: { pct: 12, tokens: 24_000, max: 200_000, breakdown: Array.from({ length: 12 }, (_, i) => ({ label: `Category ${i}`, tokens: 10 })) },
  rewindPts: Array.from({ length: 50 }, (_, i) => ({ turn: i, seq: i * 10, uuid: 'a5a5a5a5-0000-4000-8000-000000000000' })),
  allow: Array.from({ length: 30 }, (_, i) => `Bash(npm run job-${i}:*)`), once: ['k'], decidedCards: ['c'], cursorRuns: ['r'], taintSources: ['browser'],
}
/** What the desktop list, the New tab, the iPhone's row and a linked computer read off a row. */
const kept: Partial<Rec> = {
  origin: 'user', branch: 'feat/x', model: 'opus', engine: 'claude-code', step: 'Thinking', phase: 'ready', machineId: 'local', files: ['a.ts', 'b.ts'], error: 'It stopped',
  startedAt: 2, turnAt: 3, endedAt: 4, sleepingAt: 5, unreadAt: 6, pinnedAt: 7, pinOrder: 1, manualOrder: 2, snoozedUntil: 8, wokeAt: 9, settledAt: 10, autoSettle: 'never', groupId: 'g1', tags: ['later'], delegatedBy: 'parent',
  linkedPrs: [{ url: 'https://github.com/o/r/pull/2', watch: true, checks: 'pending' }], linkedIssues: [{ url: 'https://github.com/o/r/issues/3', tracker: 'github', scope: 'o/r', key: '3', displayKey: '#3' }], dismissedPrs: ['https://github.com/o/r/pull/1'],
  waiting: { kind: 'approval', approvalId: 'ap', title: 'Run it', toolName: 'Bash' }, notice: { kind: 'offline', text: 'Offline', machine: 'Mini', at: 1 }, limitWait: { at: 5 },
}
const result: Rec['result'] = {
  at: 1, message: 'All done. '.repeat(300), filesChanged: 2, insertions: 5, files: Array.from({ length: 30 }, (_, i) => ({ path: `src/some/folder/file-${i}.ts`, status: 'M', add: 1, del: 1 })),
  pr: { url: 'https://github.com/o/r/pull/1', number: 1, state: 'open', draft: true, checks: 'passed', verifiedAt: 1 },
}

function world(fn: (w: { ctx: Ctx; put(id: string, over: Partial<Rec>): Rec; get<T>(path: string, token?: string): Promise<{ body: T; bytes: number }> }) => Promise<void>): () => Promise<void> {
  return async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const app = createApp(ctx, 'tok'), agent = ctx.agents.ensureMain().id
      await fn({
        ctx,
        put: (id, over) => { const r = { ...newRec(agent, '/tmp/x'), id, title: `Session ${id}`, prompt: 'Fix the login page', live: false, state: 'idle' as const, ...over }; sessions(ctx).put(r); return r },
        get: async <T,>(path: string, token = 'tok') => {
          const res = await app.request(`/api/claude-code${path}`, { headers: { authorization: `Bearer ${token}` } })
          assert.equal(res.status, 200, path)
          const text = await res.text()
          return { body: JSON.parse(text) as T, bytes: Buffer.byteLength(text) }
        },
      })
    } finally { cleanup() }
  }
}

test('600 sessions, some with 60 KB prompts, are listed in under 500 KB; one session still answers in full', world(async ({ put, get }) => {
  const long = `Read all of this first. ${'word '.repeat(12_000)}`
  for (let i = 0; i < 600; i++) put(`s${i}`, { ...heavy, result, ...(i % 6 ? {} : { prompt: long }), ...(i % 10 ? { settledAt: i + 1 } : {}) })
  const all = await get<Rec[]>('/sessions')
  assert.equal(all.body.length, 600)
  assert.ok(all.bytes < 500_000, `${all.bytes} bytes`)
  assert.equal(Math.max(...all.body.map((s) => s.prompt.length)), 200)
  assert.equal(all.body.find((s) => s.id === 's6')!.prompt, long.slice(0, 200), 'the start of the prompt still names a session with no title')
  assert.equal((await get<Rec[]>('/sessions?settled=0')).body.length, 60)

  const one = (await get<Rec>('/sessions/s6')).body
  assert.equal(one.prompt, long)
  assert.deepEqual(one.caps, caps)
  assert.equal(one.lastText, heavy.lastText)
  assert.equal(one.goal!.text, heavy.goal!.text)
  assert.equal(one.result!.message, result!.message!.slice(0, 2048))
  assert.equal(one.result!.files!.length, 30)
}))

test('a linked computer\'s settled sessions are left out with this one\'s own, and are still in the whole list', world(async ({ ctx, put, get }) => {
  put('here', {}); put('here-old', { settledAt: 5 })
  const far = [{ id: 'far' }, ...Array.from({ length: 50 }, (_, i) => ({ id: `far-old-${i}`, settledAt: i + 1 }))].map((o) => listRow({ ...newRec('their-bot', '/srv/repo'), title: o.id, live: false, state: 'idle', ...o }))
  const srv = http.createServer((req, res) => { const hit = req.url === '/api/claude-code/sessions?light=1'; res.writeHead(hit ? 200 : 404, { 'content-type': 'application/json' }); res.end(JSON.stringify(hit ? far : {})) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    ctx.store<PeerRow>('claude_code_peers').put({ id: 'p1', name: 'Box', url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, tokenSealed: seal(ctx.cfg.dataRoot, 'link-token'), pairedAt: 1 })
    const light = (await get<Rec[]>('/sessions?settled=0')).body
    assert.deepEqual(light.map((s) => s.id).sort(), ['far', 'here'])
    assert.equal(light.find((s) => s.id === 'far')!.peer!.label, 'Box')
    assert.equal((await get<Rec[]>('/sessions')).body.length, 53)
  } finally { srv.closeAllConnections(); srv.close() }
}))

test('a row keeps what the lists and the iPhone read, and leaves the rest to the session itself', world(async ({ put, get }) => {
  put('s1', { ...heavy, ...kept, result })
  const [row] = (await get<Rec[]>('/sessions')).body
  for (const [k, v] of Object.entries(kept)) assert.deepEqual(row![k as keyof Rec], v, k)
  assert.deepEqual(row!.result, { at: 1, filesChanged: 2, insertions: 5, pr: result!.pr })
  for (const k of ['id', 'agentId', 'title', 'state', 'live', 'repoId', 'createdAt', 'cwd', 'turns', 'source', 'tokens', 'costUsd'] as const) assert.ok(k in row!, k)
  for (const k of Object.keys(heavy)) assert.ok(!(k in row!), k)
}))

test('a paired owner device that does not ask for light rows may be an older server, and gets whole records', world(async ({ ctx, put, get }) => {
  const prompt = `${'p'.repeat(5000)} END`
  put('s1', { ...heavy, result: { ...result!, message: 'the last words' }, prompt })
  const paired = (name: string, over: object) => { const token = `token-${name}`, now = Date.now(); devices(ctx).put({ id: token, label: name, platform: 'linux', tokenHash: sha(token), createdAt: now, lastSeenAt: now, grant: 'owner', ...over }); return token }
  const first = async (path: string, token?: string) => (await get<Rec[]>(path, token)).body[0]!
  for (const token of [paired('linked', { scope: 'code' }), paired('home', {})]) { // links made before the scope existed have none
    const old = await first('/sessions', token), light = await first('/sessions?light=1', token)
    assert.deepEqual([old.prompt, old.result!.message], [prompt, 'the last words'], token)
    assert.deepEqual([light.prompt.length, light.result!.message], [200, undefined], token)
  }
  assert.equal((await first('/sessions')).prompt.length, 200, 'the app on this computer')
}))

test('the Settled page and the Archive list send the same light rows', world(async ({ put, get }) => {
  put('settled', { ...heavy, result, prompt: 'p'.repeat(60_000), settledAt: 5 })
  put('archived', { ...heavy, result, prompt: 'p'.repeat(60_000), archivedAt: 5 })
  const rows = [...(await get<{ rows: Rec[] }>('/settled')).body.rows, ...(await get<Rec[]>('/sessions?archived=1')).body]
  assert.deepEqual(rows.map((r) => r.id), ['settled', 'archived'])
  for (const r of rows) assert.ok(r.prompt.length === 200 && !('caps' in r) && !r.result!.message, r.id)
}))

test('a prompt is never cut through an emoji', () => {
  const at = (n: number) => listRow({ id: 'x', prompt: `${'a'.repeat(n)}\u{1F680} go` } as never).prompt
  assert.equal(at(199), 'a'.repeat(199))
  assert.equal(at(198), `${'a'.repeat(198)}\u{1F680}`)
})

test('a row with no prompt or result (an older linked computer) is left as it is', () => {
  assert.deepEqual(listRow({ id: 'x', title: 'X' } as never), { id: 'x', title: 'X' })
})
