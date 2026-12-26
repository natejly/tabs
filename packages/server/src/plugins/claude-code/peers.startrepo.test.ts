import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { type PeerRow, startOnPeer } from './peers.js'
import { saveConfig, config } from './store.js'

const realFetch = globalThis.fetch
const isProof = (u: unknown): boolean => String(u).includes('/device-proof') // a server from before the proof answers 404
const noProof = (): Response => new Response('Not Found', { status: 404 })
afterEach(() => { globalThis.fetch = realFetch })

function setup() {
  const { ctx } = makeCtx(new FakeClaude([]))
  const row: PeerRow = { id: 'p1', name: 'sliger-ubuntu', url: 'http://127.0.0.1:1', tokenSealed: seal(ctx.cfg.dataRoot, 'tok'), pairedAt: 1, machine: { id: 'sliger', label: 'sliger-ubuntu', platform: 'linux' }, bound: true }
  const cfg = config(ctx)
  const rp = (id: string, path: string, machineId?: string) => ({ id, label: id, path, base: 'origin/main', ...(machineId ? { machineId } : {}) })
  saveConfig(ctx, { ...cfg, repos: [rp('onbeta', '/srv/proj', 'sliger'), rp('onpeerrow', '/srv/other', 'peer:p1'), rp('onmac', '/Users/n/x', 'mac'), rp('here', '/home/n/here')] })
  const sent: any[] = []
  globalThis.fetch = (async (u: unknown, init?: RequestInit) => { if (isProof(u)) return noProof(); sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ id: 's1' }), { status: 200 }) }) as typeof fetch
  return { ctx, row, sent }
}

test('a repo on the linked computer is sent as its folder, keeping the worktree choice', async () => {
  const { ctx, row, sent } = setup()
  const r = await startOnPeer(ctx, row, { repoId: 'onbeta', machineId: 'sliger', workspace: 'new', engine: 'claude-code', prompt: 'hi' }, 'owner')
  assert.equal(r.status, 200)
  assert.deepEqual(sent[0], { path: '/srv/proj', workspace: 'new', engine: 'claude-code', prompt: 'hi' })
  await startOnPeer(ctx, row, { repoId: 'onpeerrow', engine: 'claude-code' }, 'owner')
  assert.equal(sent[1].path, '/srv/other')
})

test('a browsed path goes through unchanged', async () => {
  const { ctx, row, sent } = setup()
  await startOnPeer(ctx, row, { path: '/home/x/browsed', machineId: 'sliger', engine: 'claude-code' }, 'owner')
  assert.deepEqual(sent[0], { path: '/home/x/browsed', engine: 'claude-code' })
})

test('a repo on another computer is refused, naming where it is', async () => {
  const { ctx, row, sent } = setup()
  await assert.rejects(startOnPeer(ctx, row, { repoId: 'onmac', engine: 'claude-code' }, 'owner'), /not on sliger-ubuntu/)
  await assert.rejects(startOnPeer(ctx, row, { repoId: 'here', engine: 'claude-code' }, 'owner'), /folder on this computer, not on sliger-ubuntu/)
  await assert.rejects(startOnPeer(ctx, row, { repoId: 'nope', engine: 'claude-code' }, 'owner'), /not an approved repo/)
  assert.equal(sent.length, 0)
})

test('a folder picked on a linked computer with no daemon here is recorded for it, then starts there by path', async () => {
  const { ctx, row, sent } = setup()
  ctx.store<PeerRow>('claude_code_peers').put({ ...row, machine: undefined, bound: undefined })
  globalThis.fetch = (async (u: unknown, init?: RequestInit) => {
    if (isProof(u)) return noProof()
    if (String(u).includes('/browse')) return new Response(JSON.stringify({ path: '/home/x/proj', home: '/home/x', dirs: [], repo: true }), { status: 200 })
    sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ id: 's2' }), { status: 200 })
  }) as typeof fetch
  const { addPeerRepo } = await import('./repos.js')
  const { repo } = await addPeerRepo(ctx, 'peer:p1', '/home/x/proj')
  assert.equal(repo.machineId, 'peer:p1')
  assert.equal((await addPeerRepo(ctx, 'peer:p1', '/home/x/proj')).repo.id, repo.id, 'idempotent')
  await startOnPeer(ctx, { ...row, machine: undefined }, { repoId: repo.id, engine: 'claude-code' }, 'owner')
  assert.equal(sent.at(-1).path, '/home/x/proj')
})
