import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { ChaosServer, waitUntil } from './harness.js'

// A server booted with BOATHOUSE_FAKE_PROVIDER=1 (every e2e and chaos run, with the owner's real HOME) must start no container runtime, no claude and no network call, even with a session on file.
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'seal-')))
after(() => rmSync(tmp, { recursive: true, force: true }))

function sealed(extra: Record<string, string> = {}) {
  const decoy = join(tmp, 'decoy'), home = join(tmp, 'home'), log = join(tmp, 'seal.log')
  execFileSync('mkdir', ['-p', decoy, home]); writeFileSync(log, '')
  for (const b of ['colima', 'claude', 'docker', 'container', 'limactl', 'zsh', 'llama-server', 'pmset']) { writeFileSync(join(decoy, b), `#!/bin/sh\necho "decoy $0 $*" >> "${log}"\nexit 1\n`); chmodSync(join(decoy, b), 0o755) }
  const guard = fileURLToPath(new URL('./sealguard.mjs', import.meta.url))
  return { log, env: { NODE_TEST_CONTEXT: '', HOME: home, PATH: `${decoy}:${process.env.PATH}`, BOATHOUSE_BIN_DIRS: decoy, NODE_OPTIONS: `--import ${guard}`, SEAL_LOG: log, SEAL_DECOY: decoy, ...extra } }
}

test('a fake-provider server with a Claude Code session on file starts no runtime, claude or network in 12 s, and a restart posts one notice and no model turn', { timeout: 120_000 }, async () => {
  const repo = join(tmp, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', repo]); execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'seed'])
  const script = join(tmp, 'script.json')
  writeFileSync(script, JSON.stringify({ code: { match: 'zzcode', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'start', repo: 'r1', prompt: 'work on it', worktree: 'none', title: 'Sealed' } }] } }))
  const { log, env } = sealed()
  const s = new ChaosServer({ fakeScript: script, env })
  try {
    await s.start()
    const cfg = (await s.api('GET', '/api/claude-code/config')).body as object
    await s.api('PUT', '/api/claude-code/config', { ...cfg, repos: [{ id: 'r1', label: 'R', path: repo, base: 'main' }], auth: 'apiKey', interactive: false })
    await s.api('PUT', '/api/settings', { autonomyOverride: true, assistant: { decide: false } })
    const id = (await s.api<{ id: string }>('POST', '/api/agents', { name: 'Sealed' })).body.id
    const agents = async () => (await s.api<{ id: string; status: string; plugins: string[] }[]>('GET', '/api/agents')).body.find((a) => a.id === id)!
    await waitUntil(async () => (await agents()).status === 'idle', 20_000, 'setup turn')
    await s.api('PATCH', `/api/agents/${id}`, { plugins: [...(await agents()).plugins, 'claude-code'] })
    await s.api('POST', '/api/sendPrompt', { agentId: id, messageId: 'go', text: 'please zzcode' })
    // Working in the owner's own checkout always asks first.
    const card = await waitUntil(async () => (await s.api<{ approvalId: string; actionHash: string }[]>('GET', '/api/approvals')).body[0], 20_000, 'the start card')
    assert.equal((await s.api('POST', `/api/approvals/${card.approvalId}/resolve`, { resolution: 'allow-once', actionHash: card.actionHash })).status, 200)
    await waitUntil(async () => (await s.api<{ agentId: string }[]>('GET', '/api/claude-code/sessions')).body.some((x) => x.agentId === id), 20_000, 'a session on file')
    await waitUntil(async () => (await s.api<{ id: string; state: string }[]>('GET', '/api/claude-code/sessions')).body.some((x) => x.state === 'running'), 20_000, 'a running session')
    const turns = async () => (await s.api<{ entries: { body: { kind: string; initiator?: string; text?: string } }[] }>('GET', `/api/agents/${id}/transcript?limit=500`)).body.entries.map((e) => e.body)
    const before = (await turns()).filter((b) => b.kind === 'user_message').length
    await s.restart() // the boot path that reconciles sessions
    await new Promise((r) => setTimeout(r, 12_000)) // colima setup fires 5 s after boot
    const after = await turns()
    const said = after.filter((b) => b.kind === 'notice' && /server restart/.test(b.text ?? '')).map((b) => b.text)
    assert.equal(said.length, 1, 'one restart notice: ' + JSON.stringify(said))
    assert.match(said[0]!, /was cut off by a server restart on "Sealed" and was resumed where it left off/)
    assert.equal(after.filter((b) => b.kind === 'user_message').length, before, 'no model turn started at boot: ' + JSON.stringify(after.filter((b) => b.kind === 'user_message').slice(before)))
    assert.equal(readFileSync(log, 'utf8').trim(), '', 'nothing spawned or fetched:\n' + readFileSync(log, 'utf8'))
  } finally { await s.cleanup() }
})

test('a fake-provider server on a real-data shape (claude-cli model, plan backend on, local retrieval, a send) probes no claude, shell, llama-server, power or container runtime', { timeout: 120_000 }, async () => {
  const { log, env } = sealed({ SHELL: '/bin/zsh' })
  const s = new ChaosServer({ env })
  try {
    await s.start()
    await s.api('PUT', '/api/settings', { model: 'claude-cli:claude-sonnet-5-5', assistant: { decide: false } })
    await s.api('PUT', '/api/claude-plan/config', { enabled: true, prewarm: true })
    const id = (await s.api<{ id: string }>('POST', '/api/agents', { name: 'Shape' })).body.id
    await s.api('POST', '/api/sendPrompt', { agentId: id, messageId: 'go', text: 'hello' })
    for (const path of ['/api/claude-plan/status', '/api/retrieval/status', '/api/setup/box', '/api/computer/boxes', '/api/local-runtimes']) await s.api('GET', path)
    await s.restart() // boot with that shape on file
    for (const path of ['/api/claude-plan/status', '/api/retrieval/status', '/api/setup/box']) await s.api('GET', path)
    await new Promise((r) => setTimeout(r, 6_000)) // the first status refresh, the power poll and colima setup are all timer-driven
    assert.equal(readFileSync(log, 'utf8').trim(), '', 'nothing spawned or fetched:\n' + readFileSync(log, 'utf8'))
  } finally { await s.cleanup() }
})

test('a sealed box tool call goes through an approval card, fails plainly after it, and spawns no container runtime', { timeout: 120_000 }, async () => {
  const script = join(tmp, 'box-script.json')
  writeFileSync(script, JSON.stringify({ w: { match: 'zzbox', tool: 'box_write_file', input: { path: 'a.txt', content: 'hi' } } }))
  const { log, env } = sealed()
  const s = new ChaosServer({ fakeScript: script, env })
  try {
    await s.start()
    const cur = (await s.api<{ approvalModes: Record<string, string> }>('GET', '/api/settings')).body
    await s.api('PUT', '/api/settings', { ...cur, autonomyOverride: true, assistant: { decide: false }, approvalModes: Object.fromEntries(Object.keys(cur.approvalModes).map((k) => [k, 'needs-approval'])) })
    const id = (await s.api<{ id: string }>('POST', '/api/agents', { name: 'Box' })).body.id
    await waitUntil(async () => (await s.api<{ id: string; status: string }[]>('GET', '/api/agents')).body.find((a) => a.id === id)?.status === 'idle', 20_000, 'setup turn')
    await s.api('POST', '/api/sendPrompt', { agentId: id, messageId: 'go', text: 'please zzbox' })
    const pending = await waitUntil(async () => (await s.api<{ approvalId: string; actionHash: string }[]>('GET', '/api/approvals')).body[0], 20_000, 'a box approval card')
    await s.api('POST', `/api/approvals/${pending.approvalId}/resolve`, { resolution: 'allow-once', actionHash: pending.actionHash })
    const tool = async () => (await s.api<{ entries: { body: { kind: string; status?: string } }[] }>('GET', `/api/agents/${id}/transcript?limit=500`)).body.entries.map((e) => e.body).find((b) => b.kind === 'tool_call')
    await waitUntil(async () => ['error', 'failed'].includes((await tool())?.status ?? ''), 20_000, 'the approved call fails')
    assert.equal(readFileSync(log, 'utf8').trim(), '', 'nothing spawned or fetched:\n' + readFileSync(log, 'utf8'))
  } finally { await s.cleanup() }
})

test('offline() is on only for BOATHOUSE_FAKE_PROVIDER=1, so production is unchanged', async () => {
  const { offline } = await import('../offline.js')
  const was = process.env.BOATHOUSE_FAKE_PROVIDER
  try {
    delete process.env.BOATHOUSE_FAKE_PROVIDER; assert.equal(offline(), false)
    process.env.BOATHOUSE_FAKE_PROVIDER = '0'; assert.equal(offline(), false)
    process.env.BOATHOUSE_FAKE_PROVIDER = '1'; assert.equal(offline(), true)
  } finally { if (was === undefined) delete process.env.BOATHOUSE_FAKE_PROVIDER; else process.env.BOATHOUSE_FAKE_PROVIDER = was }
})
