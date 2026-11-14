import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { FAKE, rig } from './rig.js'
import { browser, cancelSignin, openSigninPage, openSystem, signinState, startSignin, submitCode } from './signin.js'
import { claudeStatus, resetStatus } from './status.js'

const out = { loggedIn: false, authMethod: 'none' }

test('sign-in: a printed URL on a foreign host is dropped', async () => {
  await session({ url: 'https://evil.test/x', delayMs: 500 }, async ({ ctx }) => {
    startSignin(ctx, FAKE)
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(signinState().url, undefined)
  })
})

async function session(login: Record<string, unknown>, fn: (o: { ctx: ReturnType<typeof makeCtx>['ctx']; opened: string[]; r: ReturnType<typeof rig> }) => Promise<void>) {
  resetStatus()
  const r = rig({ auth: out, login, turns: [[]] })
  const m = makeCtx(new FakeClaude([]))
  const opened: string[] = []
  browser.open = async (u) => void opened.push(u)
  try { await fn({ ctx: m.ctx, opened, r }) } finally { cancelSignin(); browser.open = undefined; r.cleanup(); m.cleanup(); resetStatus() }
}

test('sign-in: keeps the printed URL for a manual open (never auto-opens) and reports signed in when the CLI exits', async () => {
  await session({ url: 'https://claude.ai/oauth/authorize?code_challenge=abc', delayMs: 600 }, async ({ ctx, opened, r }) => {
    assert.equal((await claudeStatus(ctx, FAKE)).state, 'signed_out')
    startSignin(ctx, FAKE)
    await waitFor(() => signinState().url === 'https://claude.ai/oauth/authorize?code_challenge=abc')
    await openSigninPage()
    assert.deepEqual(opened, ['https://claude.ai/oauth/authorize?code_challenge=abc'])
    await waitFor(() => signinState().phase === 'done')
    assert.equal(opened.length, 1) // only the manual open
    assert.equal((await claudeStatus(ctx, FAKE)).state, 'signed_in')
    assert.deepEqual(r.of('login')[0]!.argv, ['auth', 'login', '--claudeai'])
  })
})

test('sign-in: a pasted code is written to the CLI only while it is waiting for one', async () => {
  await session({ needsCode: true, code: 'ABC-123' }, async ({ ctx, r }) => {
    assert.equal(submitCode('x'), false) // nothing running
    startSignin(ctx, FAKE)
    await waitFor(() => signinState().needsCode === true)
    assert.equal(submitCode('ABC-123'), true)
    await waitFor(() => signinState().phase === 'done')
    assert.deepEqual(r.of('login-code').map((e) => e.code), ['ABC-123'])
  })
})

test('sign-in: a failing CLI reports failed and stays signed out', async () => {
  await session({ exit: 1 }, async ({ ctx }) => {
    startSignin(ctx, FAKE)
    await waitFor(() => signinState().phase === 'failed')
    assert.equal((await claudeStatus(ctx, FAKE)).state, 'signed_out')
  })
})

test('sign-in: timeout makes the state recoverable even when the CLI ignores SIGTERM', async () => {
  await session({ hang: true, ignoreTerm: true }, async ({ ctx }) => {
    startSignin(ctx, FAKE, 20)
    await waitFor(() => signinState().phase === 'failed')
    assert.deepEqual(signinState(), { phase: 'failed', error: 'Sign-in timed out. Start again.' })
    assert.equal(startSignin(ctx, FAKE).phase, 'waiting')
  })
})

test('sign-in: only claude.ai and anthropic.com over https are opened', async () => {
  browser.open = async () => {}
  try {
    await openSystem('https://console.anthropic.com/oauth/authorize')
    for (const bad of ['http://claude.ai/x', 'https://evil.test/claude.ai', 'https://claude.ai.evil.test/x', 'file:///etc/passwd']) await assert.rejects(openSystem(bad), bad)
  } finally { browser.open = undefined }
})
