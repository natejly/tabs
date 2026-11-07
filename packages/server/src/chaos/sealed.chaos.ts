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
  for (const b of ['colima', 'claude', 'docker', 'container', 'limactl']) { writeFileSync(join(decoy, b), `#!/bin/sh\necho "decoy $0 $*" >> "${log}"\nexit 1\n`); chmodSync(join(decoy, b), 0o755) }
  const guard = fileURLToPath(new URL('./sealguard.mjs', import.meta.url))
  return { log, env: { NODE_TEST_CONTEXT: '', HOME: home, PATH: `${decoy}:${process.env.PATH}`, BOATHOUSE_BIN_DIRS: decoy, NODE_OPTIONS: `--import ${guard}`, SEAL_LOG: log, SEAL_DECOY: decoy, ...extra } }
}

test('a fake-provider server with a Claude Code session on file starts no runtime, no claude and no network in 12 s', { timeout: 120_000 }, async () => {
  const repo = join(tmp, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', repo]); execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'seed'])
  const script = join(tmp, 'script.json')
  writeFileSync(script, JSON.stringify({ code: { match: 'zzcode', tool: 'claude_code_start', input: { repo: 'r1', prompt: 'work on it', worktree: 'none', title: 'Sealed' } } }))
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
    await waitUntil(async () => (await s.api<{ agentId: string }[]>('GET', '/api/claude-code/sessions')).body.some((x) => x.agentId === id), 20_000, 'a session on file')
    await s.restart() // the boot path that reconciles sessions
    await new Promise((r) => setTimeout(r, 12_000)) // colima setup fires 5 s after boot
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
