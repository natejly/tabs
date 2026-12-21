import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { FAKE, rig } from './rig.js'
import { cachedStatus, claudeStatus, overlay, planConfig, resetStatus, setPlanConfig } from './status.js'

const signedIn = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', email: 'owner@example.com', orgId: 'org-1234', orgName: 'Acme Corp' }

async function status(auth: Record<string, unknown>, bin = FAKE) {
  resetStatus()
  const r = rig({ auth, turns: [[]] })
  const m = makeCtx(new FakeClaude([]))
  try { return { s: await claudeStatus(m.ctx, bin), ctx: m.ctx } } finally { r.cleanup(); m.cleanup(); resetStatus() }
}

test('13. status: signed in reads only plan, method and version', async () => {
  const { s } = await status(signedIn)
  assert.deepEqual(s, { state: 'signed_in', plan: 'max', method: 'claude.ai', version: '9.9.9', enabled: false, prewarm: false })
})

test('13. status: signed out (the CLI exits 1 but still prints its JSON)', async () => {
  const { s } = await status({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' })
  assert.equal(s.state, 'signed_out')
  assert.equal(s.plan, undefined)
})

test('13. status: a missing binary is not_installed', async () => {
  const { s } = await status(signedIn, '/definitely/not/here/claude')
  assert.equal(s.state, 'not_installed')
})

test('13. status: the email, org and anything token-like never reach the status, /health or the logs', async () => {
  const lines: string[] = []
  const keep = { log: console.log, info: console.info, warn: console.warn, error: console.error }
  const sink = (...a: unknown[]) => void lines.push(a.map(String).join(' '))
  console.log = console.info = console.warn = console.error = sink
  resetStatus()
  const r = rig({ auth: { ...signedIn, subscriptionType: 'max', accessToken: 'sk-ant-oat01-SECRETSECRETSECRET', note: 'owner@example.com' }, turns: [[]] })
  const m = makeCtx(new FakeClaude([]))
  try {
    setPlanConfig(m.ctx, { enabled: true })
    const s = await claudeStatus(m.ctx, FAKE)
    const health = JSON.stringify({ status: s, cached: cachedStatus(m.ctx) })
    for (const secret of ['owner@example.com', 'sk-ant-oat01', 'Acme', 'org-1234', 'SECRET']) {
      assert.equal(health.includes(secret), false, `${secret} leaked into the status`)
      assert.equal(lines.join('\n').includes(secret), false, `${secret} leaked into a log`)
    }
    // a hostile plan field is dropped, not passed on
    resetStatus()
    fsWrite(r.dir, { auth: { ...signedIn, subscriptionType: 'owner@example.com sk-ant-oat01-ABCDEFGH' }, turns: [[]] })
    assert.equal((await claudeStatus(m.ctx, FAKE)).plan, undefined)
  } finally {
    Object.assign(console, keep)
    r.cleanup(); m.cleanup(); resetStatus()
  }
})

import fs from 'node:fs'
import path from 'node:path'
const fsWrite = (dir: string, script: unknown) => fs.writeFileSync(path.join(dir, 'script.json'), JSON.stringify(script))

test('13. the switches default off and persist in a plugin row', () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    assert.deepEqual(planConfig(m.ctx), { enabled: false, prewarm: false })
    setPlanConfig(m.ctx, { prewarm: true })
    assert.deepEqual(planConfig(m.ctx), { enabled: false, prewarm: true })
  } finally { m.cleanup() }
})

test('13. status: an unreadable auth check keeps the last answer, a real signed-out answer still flips it', async (t) => {
  resetStatus()
  const r = rig({ auth: signedIn, turns: [[]] })
  const m = makeCtx(new FakeClaude([]))
  const now = Date.now()
  let skew = 0
  t.mock.method(Date, 'now', () => now + skew)
  const settle = async (n: number) => { // the stale refresh runs in the background
    for (let i = 0; i < 400 && fs.readFileSync(path.join(r.dir, 'log.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"status"')).length < n; i++) await new Promise((res) => setTimeout(res, 50))
    await new Promise((res) => setTimeout(res, 400))
  }
  try {
    assert.equal((await claudeStatus(m.ctx, FAKE)).state, 'signed_in')
    skew = 61_000
    fsWrite(r.dir, { authRaw: '', turns: [[]] })
    await claudeStatus(m.ctx, FAKE); await settle(2)
    assert.equal((await claudeStatus(m.ctx, FAKE)).state, 'signed_in')
    fsWrite(r.dir, { auth: { loggedIn: false, authMethod: 'none' }, turns: [[]] })
    await claudeStatus(m.ctx, FAKE); await settle(3)
    let last = (await claudeStatus(m.ctx, FAKE)).state
    for (let i = 0; i < 400 && last !== 'signed_out'; i++) { await new Promise((res) => setTimeout(res, 50)); last = (await claudeStatus(m.ctx, FAKE)).state } // the background refresh lands late under load
    assert.equal(last, 'signed_out')
  } finally { r.cleanup(); m.cleanup(); resetStatus() }
})

test('13. status: a run\'s rate_limit_event newer than the usage poll overrides that window; an older one does not', () => {
  const polled = [{ kind: 'five_hour', status: 'allowed', percent: 10, resetsAt: 9e12 }, { kind: 'seven_day', status: 'allowed', percent: 20 }]
  const ev = new Map([['five_hour', { kind: 'five_hour', status: 'allowed_warning', percent: 90, resetsAt: 9e12 + 1 }], ['seven_day', { kind: 'seven_day', status: 'allowed', percent: 99 }]])
  const out = overlay(polled, 1000, ev, new Map([['five_hour', 2000], ['seven_day', 500]]))
  assert.deepEqual(out.map((w) => [w.kind, w.percent]), [['five_hour', 90], ['seven_day', 20]])
  assert.deepEqual(overlay([], 0, ev, new Map()).map((w) => w.kind), ['five_hour', 'seven_day']) // no poll yet: the events stand alone
})
