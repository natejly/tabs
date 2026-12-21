// The ptt helper must not outlive the app. Compiles only the helper's die-with-parent block (no event tap, no permission prompt, no audio).
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { PTT_STDIO } from './ptt'

const SWIFTC = '/usr/bin/swiftc'
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
async function gone(pid: number) {
  for (let i = 0; i < 50; i++) { if (!alive(pid)) return true; await new Promise((r) => setTimeout(r, 100)) }
  return false
}

for (const sig of ['SIGKILL', 'SIGTERM'] as const) {
  test(`ptt helper exits when its parent gets ${sig}`, { skip: process.platform !== 'darwin' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ptt-orphan-'))
    let childPid = 0
    try {
      const swift = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../native/ptt/main.swift'), 'utf8')
      const block = swift.slice(swift.indexOf('// die-with-parent:begin'), swift.indexOf('// die-with-parent:end'))
      assert.ok(block.includes('read(0'), 'die-with-parent block missing from main.swift')
      writeFileSync(join(dir, 'h.swift'), `import Foundation\n${block}\nsay()\nfunc say() { print("READY"); fflush(stdout) }\ndispatchMain()\n`)
      execFileSync(SWIFTC, ['-O', '-swift-version', '5', join(dir, 'h.swift'), '-o', join(dir, 'h')], { timeout: 120_000 })
      // Parent stand-in: spawns the helper exactly as voiceInput does (PTT_STDIO), reports its pid, then idles.
      const parent = spawn(process.execPath, ['-e', `
        const c = require('node:child_process').spawn(${JSON.stringify(join(dir, 'h'))}, [], { stdio: ${JSON.stringify([PTT_STDIO[0], 'pipe', 'pipe'])} })
        c.stdout.once('data', () => { console.log(c.pid) })
        setInterval(() => {}, 1000)
      `], { stdio: ['ignore', 'pipe', 'ignore'] })
      childPid = Number(await new Promise<string>((res) => parent.stdout.once('data', (d) => res(String(d).trim()))))
      assert.ok(childPid > 0 && alive(childPid))
      parent.kill(sig)
      assert.ok(await gone(childPid), `helper pid ${childPid} survived parent ${sig}`)
    } finally {
      if (childPid && alive(childPid)) process.kill(childPid, 'SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    }
  })
}
