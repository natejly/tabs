import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { WorkflowRun } from '@boathouse/protocol'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { dur, Engine, type AgentSpec, type Host, type WorkflowDef } from './engine.js'
import { ALL, relayRun, runsOf, servers, THIS } from './servers.js'

const run = (id: string, startedAt: number): WorkflowRun => ({ id, workflow: 'wf', version: '1', status: 'waiting', tags: [], startedAt, updatedAt: startedAt })

/** A linked server that answers only the run routes, and remembers what it was sent. */
async function peerServer(runs: WorkflowRun[]) {
  const seen: { method: string; url: string; auth: string | undefined; body: string }[] = []
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c as Buffer))
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization, body: Buffer.concat(chunks).toString() })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(req.url === '/api/workflows/runs' ? runs : { ...runs[0], status: 'running' }))
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  return { seen, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => srv.close() }
}

test('the server select lists this server and each linked computer; All merges their runs, each row labelled with its computer, and a computer that is down is an error line, not a failure', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const p = await peerServer([run('far-run-1', 300)])
  try {
    const peers = ctx.store<Record<string, unknown>>('claude_code_peers')
    peers.put({ id: 'p1', name: 'Studio Mac', url: p.url, tokenSealed: seal(ctx.cfg.dataRoot, 'peer-token'), pairedAt: 1 })
    peers.put({ id: 'p2', name: 'Offline box', url: 'http://127.0.0.1:1', tokenSealed: seal(ctx.cfg.dataRoot, 'x'), pairedAt: 1 })
    assert.deepEqual(servers(ctx).map((s) => s.id), [THIS, 'p1', 'p2'])
    assert.equal(servers(ctx)[0]!.label, 'This server')
    const merged = await runsOf(ctx, ALL, () => [run('near-run', 100), run('near-run-2', 500)], '/api/workflows/runs')
    assert.deepEqual(merged.runs.map((r) => [r.id, r.server?.id]), [['near-run-2', THIS], ['far-run-1', 'p1'], ['near-run', THIS]]) // newest first
    assert.equal(merged.runs.find((r) => r.id === 'far-run-1')!.server!.label, 'Studio Mac')
    assert.equal(merged.errors.length, 1)
    assert.equal(merged.errors[0]!.label, 'Offline box')
    assert.equal(p.seen[0]!.auth, undefined) // asked to prove itself first, with no token
    assert.equal(p.seen.find((s) => s.url === '/api/workflows/runs')!.auth, 'Bearer peer-token') // the link's own token, never the owner's
    const only = await runsOf(ctx, 'p1', () => [], '/api/workflows/runs')
    assert.deepEqual(only.runs.map((r) => r.id), ['far-run-1'])
    await assert.rejects(runsOf(ctx, 'nope', () => [], '/api/workflows/runs'), /No such linked server/)
  } finally { p.close(); cleanup() }
})

test('an answer for a linked server\'s run goes through that server with its reason, and its refusal comes back as the answer', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const p = await peerServer([run('far-run-1', 300)])
  try {
    ctx.store<Record<string, unknown>>('claude_code_peers').put({ id: 'p1', name: 'Studio Mac', url: p.url, tokenSealed: seal(ctx.cfg.dataRoot, 'peer-token'), pairedAt: 1 })
    const r = await relayRun(ctx, 'p1', 'POST', '/api/workflows/runs/far-run-1/answer', { name: 'ok?', choice: 'yes', reason: 'checked the diff' })
    assert.equal((r as WorkflowRun).status, 'running')
    assert.deepEqual(JSON.parse(p.seen.at(-1)!.body), { name: 'ok?', choice: 'yes', reason: 'checked the diff' })
    await assert.rejects(relayRun(ctx, 'ghost', 'GET', '/api/workflows/runs/x'), /No such linked server/)
  } finally { p.close(); cleanup() }
})

test('an answer carries an optional reason into the journal and the run log; the workflow still reads only the choice', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const host: Host = { async runAgent(_r, _n, _s: AgentSpec) { return { summary: '', files: [], values: {} } }, ask: () => 'card', closeAsk() {}, halt() {} }
    const wf: WorkflowDef = { name: 'gate', version: '1', run: async (w) => w.ask('ship?', { question: 'Ship it?', options: ['yes', 'no'] }) }
    const engine = new Engine(ctx, host, { resolve: () => wf, latest: () => wf }, () => true)
    const r = engine.start('gate', {})
    await waitFor(() => engine.get(r.id)?.waiting?.kind === 'ask')
    engine.answer(r.id, 'ship?', 'yes', '  tests are green  ')
    await waitFor(() => engine.get(r.id)?.status === 'done')
    assert.equal(engine.get(r.id)!.output, 'yes')
    const j = engine.view(r.id).journal.find((x) => x.name === 'ship?')!
    assert.equal(j.value, 'yes')
    assert.equal(j.data?.reason, 'tests are green')
    assert.equal(dur('5m'), 300_000)
  } finally { cleanup() }
})
