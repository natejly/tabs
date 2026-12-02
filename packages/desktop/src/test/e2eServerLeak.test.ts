import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// The e2e fixtures start a throwaway server per worker. A Playwright worker that is SIGKILLed or abandoned on a fixture timeout never runs its finally block,
// which left `node --import tsx src/main.ts` servers behind (2026-11-07). spawnServer's servers must exit on their own when the spawning process dies.
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

test('a throwaway e2e server does not survive the SIGKILL of the process that started it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'boathouse-leak-'))
  const port = 48000 + Math.floor(Math.random() * 990)
  const e2e = join(import.meta.dirname, '../../e2e/serverProc.ts')
  const server = join(import.meta.dirname, '../../../server')
  // The "worker": starts the server, reports its pid, then idles like a test that is still running.
  const worker = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { spawnServer } from ${JSON.stringify(e2e)}
    const s = spawnServer(${JSON.stringify(server)}, { PORT: '${port}', BOATHOUSE_E2E_CLEANUP: ${JSON.stringify(root)}, BOATHOUSE_DATA_ROOT: ${JSON.stringify(join(root, 'data'))}, BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: 'sk-ant-fake' })
    console.log('PID ' + s.pid)
    setInterval(() => {}, 1000)
  `], { cwd: join(import.meta.dirname, '../..'), stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, NODE_TEST_CONTEXT: undefined, TSX_TSCONFIG_PATH: undefined } }) // the runner's own settings (test-protocol mode, the web tsconfig) must not leak into the server
  let serverPid = 0
  try {
    serverPid = await new Promise<number>((res, rej) => {
      let out = ''
      worker.stdout!.on('data', (d) => { out += d; const m = /PID (\d+)/.exec(out); if (m) res(Number(m[1])) })
      worker.once('exit', () => rej(new Error('worker exited early')))
    })
    for (let i = 0; ; i++) { // the server is really up, not just spawned
      assert.ok(i < 120, 'server did not start')
      try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, 500))
    }
    assert.ok(alive(serverPid))
    process.kill(worker.pid!, 'SIGKILL') // killed partway: no finally, no exit handler
    for (let i = 0; i < 100 && alive(serverPid); i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(alive(serverPid), false, `server ${serverPid} survived its parent`)
    assert.equal(existsSync(root), false, 'its temp root was left behind')
  } finally {
    if (worker.pid && alive(worker.pid)) process.kill(worker.pid, 'SIGKILL')
    if (serverPid && alive(serverPid)) process.kill(serverPid, 'SIGKILL') // only the pid we started
    rmSync(root, { recursive: true, force: true })
  }
})
