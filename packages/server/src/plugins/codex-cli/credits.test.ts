import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { consumeCodexCredit, codexResetCredits } from './credits.js'
import { TEST_BIN } from './cli.js'

before(() => Object.assign(process.env, { [TEST_BIN]: path.join(import.meta.dirname, 'fakecodex.mjs'), FAKE_CODEX_CREDITS: '2', FAKE_CODEX_CONSUME: 'nothingToReset', CODEX_HOME: os.tmpdir() }))
after(() => { for (const k of [TEST_BIN, 'FAKE_CODEX_CREDITS', 'FAKE_CODEX_CONSUME']) delete process.env[k] })

test('the fake Codex app-server reports banked credits and answers a redemption with its outcome', async () => {
  assert.deepEqual(await codexResetCredits(), { availableCount: 2, nextExpiresAt: 4102444800_000 })
  assert.equal(await consumeCodexCredit('key-1'), 'nothingToReset')
})
