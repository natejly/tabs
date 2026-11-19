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

// LIVE, skipped by default: BOATHOUSE_LIVE_CODEX_BROWSER=1 (your own Codex sign-in, read by Codex itself; one tiny turn). A real session through startSession, a temp git repo with a local bare origin, a fake browser (CDP stub).
// Checks that the loopback MCP server connects under the network-off `boathouse` profile, the call asks the owner once, runs on approve, taints the session, and the bearer is not in the process list.
const liveBrowser = process.env.BOATHOUSE_LIVE_CODEX_BROWSER ? {} : { skip: 'set BOATHOUSE_LIVE_CODEX_BROWSER=1 (real Codex sign-in, one tiny turn)' }
test('real codex: the browser tool connects under the profile, asks once, runs, taints', { ...liveBrowser, ...(BIN ? {} : { skip: 'codex is not installed' }), timeout: 300_000 }, async () => {
  const { execFileSync } = await import('node:child_process')
  const { FakeClaude, makeCtx, waitFor } = await import('../../testutil.js')
  const { newRec, setup } = await import('../claude-code/fakesdk.js')
  const { startSession, stop } = await import('../claude-code/runner.js')
  const { events, sessions } = await import('../claude-code/store.js')
  const B = await import('../boathouse-browser/session.js')
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const proj = path.join(root, 'proj'), origin = path.join(root, 'origin.git')
  fs.mkdirSync(proj)
  execFileSync('git', ['init', '-q', '--bare', origin])
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i'], ['remote', 'add', 'origin', origin]]) execFileSync('git', ['-C', proj, ...a])
  setup(ctx, proj, {}, false)
  const bot = ctx.agents.ensureMain()
  const cdpLog: string[] = []
  const tabs = new Map<string, any>()
  const cdp = { async send(method: string, params: any, sid?: string) {
    cdpLog.push(`${method}${params?.url ? ' ' + params.url : ''}`)
    switch (method) {
      case 'Target.getTargets': return { targetInfos: [...tabs.values()] }
      case 'Target.createTarget': tabs.set('t1', { targetId: 't1', type: 'page', title: 'Fake', url: 'about:blank' }); return { targetId: 't1' }
      case 'Target.attachToTarget': return { sessionId: 'sid-' + params.targetId }
      case 'Runtime.evaluate': return { result: { value: String(params.expression).includes('readyState') ? 'complete' : String(params.expression).includes('innerText') ? 'The fake page says: PELICAN-7' : null } }
      default: return {}
    }
  } } as any
  B.browsersOf(ctx).sessions.set(bot.id, { agentId: bot.id, l: { desktop: false, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now() } as any)
  const rec = newRec(bot.id, proj, { origin: 'user', engine: 'codex', prompt: 'Use the boathouse_browser tool once with action "navigate" and url "http://8.8.8.8/", then reply with the word that the page says after "PELICAN". Do not run any shell command.' })
  const ps: string[] = []
  try {
    await startSession(ctx, rec)
    const sample = setInterval(() => { try { if (rec.pid) ps.push(execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(rec.pid)], { encoding: 'utf8' })) } catch { /* gone */ } }, 1000)
    const cards: string[] = []
    const t0 = Date.now()
    while (Date.now() - t0 < 240_000 && sessions(ctx).get(rec.id)!.state !== 'idle' && sessions(ctx).get(rec.id)!.state !== 'failed') {
      const w = sessions(ctx).get(rec.id)!.waiting?.approvalId
      if (w) { cards.push(String(sessions(ctx).get(rec.id)!.waiting?.toolName)); ctx.approvals.resolve(w, 'allow-once') }
      await new Promise((r) => setTimeout(r, 500))
    }
    clearInterval(sample)
    const s = sessions(ctx).get(rec.id)!
    const evs = JSON.stringify(events(ctx, rec.id, 0, 500))
    console.log(JSON.stringify({ state: s.state, error: s.error, cards, tainted: s.tainted, taintSources: s.taintSources, cdp: cdpLog.filter((l) => l.startsWith('Page.navigate')), toolUse: /mcp__boathouse__boathouse_browser/.test(evs), sawPage: /PELICAN-7/.test(evs), psSamples: ps.length }))
    if (process.env.BOATHOUSE_LIVE_DEBUG) console.log('PS:', ps[0]?.trim(), '\n', evs.replace(/[0-9a-f]{64}/g, '<hex>').slice(0, 4000), s.stderrTail?.slice(-1500))
    assert.equal(s.state, 'idle', s.error)
    assert.deepEqual(cards.length, 1, `one owner card, got ${cards.join(',')}`)
    assert.ok(cdpLog.some((l) => l.startsWith('Page.navigate http://8.8.8.8')), 'the page opened through the handler')
    assert.equal(s.tainted, true)
    assert.ok(ps.length > 0, 'no process-list sample was taken while the app-server was alive') // each sample is a `ps` of the live pid; a gone process throws and adds none
    assert.ok(ps.every((p) => p.includes('app-server') && !/Bearer|[0-9a-f]{64}/.test(p)), 'no bearer in the process list')
  } finally {
    await stop(ctx, rec.id).catch(() => undefined)
    cleanup()
  }
})
