import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { startServer, TEST_HOME } from './cli.js'
import { handshake, Rpc } from './rpc.js'

// Opt in: BOATHOUSE_LIVE_CODEX=1. The real `codex app-server` in an isolated HOME and CODEX_HOME (never ~/.codex), no login, no model call:
// the handshake, `account/read` and `model/list` are all answered without an account. A turn is not started.
const live = process.env.BOATHOUSE_LIVE_CODEX ? {} : { skip: 'set BOATHOUSE_LIVE_CODEX=1' }
const BIN = process.env.BOATHOUSE_CODEX_REAL ?? ['/opt/homebrew/bin/codex', '/usr/local/bin/codex'].find((p) => fs.existsSync(p))

test('real codex app-server: handshake, account/read and model/list with no login', { ...live, ...(BIN ? {} : { skip: 'codex is not installed' }) }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-live-'))
  const saved = process.env[TEST_HOME]
  process.env[TEST_HOME] = home
  const server = startServer(BIN!, home, { PATH: process.env.PATH })
  try {
    const rpc = new Rpc(server)
    await handshake(rpc, '1')
    const a = await rpc.request<{ account: unknown; requiresOpenaiAuth: boolean }>('account/read', {})
    assert.equal(a.account, null) // an isolated home is signed out
    const m = await rpc.request<{ data: { id: string }[] }>('model/list', {})
    assert.ok(m.data.length > 0 && typeof m.data[0]!.id === 'string')
  } finally {
    server.kill()
    if (saved === undefined) delete process.env[TEST_HOME]; else process.env[TEST_HOME] = saved
    fs.rmSync(home, { recursive: true, force: true })
  }
})
