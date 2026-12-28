import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeSession } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say } from './fakesdk.js'
import { mem } from './memory.js'
import { liveOf, liveRec, startSession, suspendIfStale, stop } from './runner.js'
import { DEFAULT_CONFIG, saveConfig, sessions, type Rec } from './store.js'
import { codeTools, WAIT } from './tools.js'

// A Bot's `code` end == the owner's End button: one function (endsession.ts), the same resulting state. Scope, sleeping, owner cards, bulk, peers.
let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })
const wait = () => ({ wait: new Gate().promise })

interface X {
  ctx: Ctx; repo: string; bot: string; other: string; fakes: ReturnType<typeof installFake>['fakes']
  run(id: string, input: Record<string, unknown>, authorizedBy?: string): Promise<string>
  prepare(id: string, input: Record<string, unknown>): Promise<Record<string, unknown>>
  summary(input: Record<string, unknown>): string
  start(): Promise<Rec>
  /** A live session started the way the owner's New tab does (stays live and idle after its turn). */
  begin(over?: Partial<Rec>): Promise<Rec>
  put(over: Partial<Rec>): Rec
  http(p: string, method?: string): Promise<Response>
}
function t(name: string, scripts: Parameters<typeof installFake>[0], fn: (x: X) => Promise<void>): void {
  test(name, { skip: gitOk ? false : 'git is not installed' }, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-end-')))
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    const fake = installFake(scripts)
    const orig = mem.level, pollMs = WAIT.pollMs
    mem.level = () => 50
    WAIT.pollMs = 10
    const bot = ctx.agents.ensureMain().id
    const other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id
    const app = createApp(ctx, 'tok')
    const tc = (id: string, authorizedBy?: string) => ({ ctx, source: 'user', signal: new AbortController().signal, widget: () => assert.fail('no card is raised'), authorizedBy, t: { agent: ctx.agents.get(id)!, tAgentId: id, tSessionId: ctx.agents.get(id)!.currentSessionId, mSessionId: ctx.agents.get(id)!.currentSessionId }, turn: { tainted: false, sources: new Set<string>() } }) as never
    const def = (n: string) => codeTools.find((d) => d.name === n)!
    const x: X = {
      ctx, repo, bot, other, fakes: fake.fakes,
      run: (id, input, authorizedBy) => def('code').run(input, tc(id, authorizedBy)),
      prepare: (id, input) => def('code').prepare!(input, tc(id) as never),
      summary: (input) => def('code').summary!(input, undefined as never),
      start: async () => {
        const out = await def('code').run({ action: 'start', repo: 'r1', prompt: 'x', branch: `b-${sessions(ctx).list().length}`, worktree: 'new' }, tc(bot))
        return sessions(ctx).get(/session (\S+)/.exec(out)![1]!)!
      },
      begin: async (over = {}) => { const r = newRec(bot, repo, { title: 'x', origin: 'agent', ...over }); await startSession(ctx, r); return sessions(ctx).get(r.id)! },
      put: (over) => { const r = newRec(bot, repo, { phase: 'running', live: true, state: 'running', ...over }); sessions(ctx).put(r); return r },
      http: (p, method = 'GET') => Promise.resolve(app.request(`/api/claude-code${p}`, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' } })),
    }
    try { await fn(x) } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = orig; WAIT.pollMs = pollMs; cleanup(); fs.rmSync(repo, { recursive: true, force: true })
    }
  })
}
const rec = (x: X, id: string): Rec => sessions(x.ctx).get(id)!
const ended = (x: X, id: string): void => { assert.equal(rec(x, id).state, 'stopped'); assert.equal(rec(x, id).live, false); assert.equal(rec(x, id).sleepingAt, undefined) }

t('a Bot ends its own running session (mid-turn): stopped, in history, "Ended by" on the tab, audited', [[init(), wait()]], async (x) => {
  const s = await x.start()
  assert.equal(rec(x, s.id).state, 'running')
  const out = await x.run(x.bot, { action: 'end', session: s.id })
  assert.match(out, /Ended "x" \(was mid-turn, the turn was cut\)\. History is kept: the worktree, commits and transcript stay/)
  ended(x, s.id)
  assert.match(rec(x, s.id).notice?.text ?? '', /^Ended by /)
  assert.ok(x.ctx.audit.list({ kinds: ['claude_code_session_ended'] }).some((e) => JSON.stringify(e).includes(s.id)), 'audited')
  assert.ok(fs.existsSync(rec(x, s.id).cwd), 'the worktree stays')
  assert.match(await x.run(x.bot, { action: 'end', session: s.id }), /already ended/, 'a second end changes nothing')
})

t('a Bot ends its own idle session; `stop` is an accepted alias', [[init(), done()]], async (x) => {
  const s = await x.begin({ origin: 'user', bots: [x.bot] }) // one it joined: it stays open when idle (a Bot-started one closes itself after its turn)
  await waitFor(() => rec(x, s.id).state === 'idle')
  assert.equal(rec(x, s.id).live, true)
  assert.deepEqual(await x.prepare(x.bot, { action: 'stop', session: s.id }), { action: 'stop', session: s.id }, 'no card for its own idle session')
  assert.match(await x.run(x.bot, { action: 'stop', session: s.id }), /Ended "x" \(was idle\)/)
  ended(x, s.id)
})

t('a Bot ends a sleeping session without waking it (named, or the only one when it names none)', [[init(), done()]], async (x) => {
  const s = await x.begin({ origin: 'user', bots: [x.bot] })
  await waitFor(() => rec(x, s.id).state === 'idle')
  assert.ok(suspendIfStale(x.ctx, liveOf(x.ctx, s.id)!, Date.now() + 10 * 24 * 3_600_000), 'the stale timer put it to sleep')
  await waitFor(() => !rec(x, s.id).live)
  assert.ok(rec(x, s.id).sleepingAt)
  const starts = x.fakes.length
  assert.match(await x.run(x.bot, { action: 'end' }), /Ended "x" \(was asleep, not woken\)/, 'no session named: the sleeping one is the one to end')
  ended(x, s.id)
  assert.equal(x.fakes.length, starts, 'nothing was spawned to end it')
})

t('the owner\'s End route and a Bot end land in the same state, sleeping included', [[init(), wait()]], async (x) => {
  const a = x.put({ title: 'Asleep A', live: false, state: 'idle', sleepingAt: Date.now(), origin: 'user', bots: [] }) // no Bot to wake about the owner's stop
  const b = x.put({ title: 'Asleep B', live: false, state: 'idle', sleepingAt: Date.now(), origin: 'user', bots: [x.bot] })
  assert.equal((await x.http(`/sessions/${a.id}/stop`, 'POST')).status, 200)
  await x.run(x.bot, { action: 'end', session: b.id })
  for (const id of [a.id, b.id]) ended(x, id)
  assert.equal(rec(x, a.id).phase, rec(x, b.id).phase)
  assert.equal(rec(x, a.id).notice, undefined, 'the owner needs no "Ended by" line'); assert.match(rec(x, b.id).notice?.text ?? '', /^Ended by /)
})

t('an owner-started session: one "End <title>?" card, no join; refused without the approved card; ends with it', [[init(), wait()]], async (x) => {
  const s = x.put({ title: 'From the New tab', bots: [], origin: 'user' })
  const p = await x.prepare(x.bot, { action: 'end', session: 'New tab', _end: false })
  assert.equal(p._end, true, 'the card class is set by the server, never the model'); assert.equal(p._sensitive, 'override')
  assert.equal(x.summary(p), 'End "From the New tab"?')
  assert.match(await x.run(x.bot, { action: 'end', session: s.id }), /Not ended: .*started by the owner.*approval card/)
  for (const a of ['standing-no', undefined, 'auto']) assert.match(await x.run(x.bot, { action: 'end', session: s.id }, a), /Not ended/)
  assert.equal(rec(x, s.id).state, 'running')
  assert.equal(codeTools.find((d) => d.name === 'code')!.destructive!(p), true)
  // with the card (the loop's proof) it ends; no join happened, so it never became the Bot's
  const out = await x.run(x.bot, { action: 'end', session: s.id }, 'approval')
  assert.match(out, /Ended "From the New tab"/)
  assert.deepEqual(rec(x, s.id).bots ?? [], [])
})

t('another Bot\'s session is refused without the owner\'s approval and names whose it is', [[init(), wait()]], async (x) => {
  const s = x.put({ title: 'Theirs', agentId: x.other, bots: [x.other], origin: 'agent' })
  const p = await x.prepare(x.bot, { action: 'end', session: 'Theirs' })
  assert.equal(p._end, true); assert.equal(x.summary(p), 'End "Theirs" (started by Other)?')
  assert.match(await x.run(x.bot, { action: 'end', session: s.id }), /Not ended: .*started by Other.*approval card/)
  assert.match(await x.run(x.bot, { action: 'end', session: s.id }, 'standing'), /Ended|Not ended/) // standing counts only when the Bot has Skip (answered())
  assert.equal(rec(x, s.id).live === false && rec(x, s.id).state === 'stopped', false, 'not ended with a merely standing authorization')
})

t('a session the owner is typing in needs the card even when it is the Bot\'s own', [[init(), wait()]], async (x) => {
  const s = await x.start()
  for (const r of [rec(x, s.id), liveRec(x.ctx, s.id)]) if (r) r.ownerInputAt = Date.now()
  const p = await x.prepare(x.bot, { action: 'end', session: s.id })
  assert.equal(p._ownerActive, true)
  assert.match(await x.run(x.bot, { action: 'end', session: s.id }), /Not ended: .*owner typing in it.*approval card/)
  assert.match(await x.run(x.bot, { action: 'end', session: s.id }, 'approval'), /Ended/)
})

t('bulk: "all idle" ends its own idle and sleeping sessions, skips ones mid-turn, never another\'s; each is reported', [[init(), done()]], async (x) => {
  const idle = await x.begin({ title: 'Idle one', origin: 'user', bots: [x.bot] })
  await waitFor(() => rec(x, idle.id).state === 'idle')
  const asleep = x.put({ title: 'Asleep one', live: false, state: 'idle', sleepingAt: Date.now() })
  const busy = x.put({ title: 'Busy one' })
  const theirs = x.put({ title: 'Theirs idle', agentId: x.other, bots: [x.other], state: 'idle' })
  const mine = x.put({ title: 'Already done', live: false, state: 'stopped' })
  assert.deepEqual(await x.prepare(x.bot, { action: 'end', session: 'all idle' }), { action: 'end', session: 'all idle' }, 'only its own: no card')
  const out = await x.run(x.bot, { action: 'end', session: 'all idle' })
  assert.match(out, /^Ended 2 of 2\. /); assert.match(out, /Ended "Idle one" \(was idle\)/); assert.match(out, /Ended "Asleep one" \(was asleep, not woken\)/); assert.match(out, /Skipped: "Busy one" is in the middle of a turn/)
  assert.match(out, /History is kept/)
  ended(x, asleep.id)
  assert.equal(rec(x, busy.id).state, 'running'); assert.equal(rec(x, theirs.id).state, 'idle'); assert.equal(rec(x, mine.id).state, 'stopped')
  assert.equal(rec(x, idle.id).state, 'stopped')
  assert.match(await x.run(x.bot, { action: 'end', session: 'all idle' }), /None of your sessions is idle/)
})

t('bulk list: own ones end at once, owner-started ones in the list get ONE combined card', [[init(), done()], [init(), done()], [init(), done()]], async (x) => {
  const a = await x.begin({ title: 'Mine A', origin: 'user', bots: [x.bot] })
  const o1 = await x.begin({ title: 'Owner one', origin: 'user', bots: [] })
  const o2 = await x.begin({ title: 'Owner two', origin: 'user', bots: [] })
  for (const r of [a, o1, o2]) await waitFor(() => rec(x, r.id).state === 'idle')
  const input = { action: 'end', sessions: [a.id, o1.id, o2.id] }
  const p = await x.prepare(x.bot, input)
  assert.equal(p._end, true)
  assert.equal(x.summary(p), 'End 2 sessions: "Owner one", "Owner two"?', 'one question, naming the ones that need it')
  const no = await x.run(x.bot, input)
  assert.match(no, /^Ended 1 of 3\. /); assert.match(no, /Ended "Mine A"/); assert.equal((no.match(/Not ended/g) ?? []).length, 2)
  assert.equal(rec(x, a.id).state, 'stopped'); assert.equal(rec(x, o1.id).state, 'idle')
  const yes = await x.run(x.bot, input, 'approval')
  assert.match(yes, /Ended "Owner one"/); assert.match(yes, /Ended "Owner two"/); assert.match(yes, /"Mine A" was already ended/)
  ended(x, o1.id); ended(x, o2.id)
})

t('a session on another computer\'s server is ended there: the request goes to its owner, behind the one card', [], async (x) => {
  const hits: string[] = []
  const srv = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url} ${req.headers.authorization}`)
    res.setHeader('content-type', 'application/json')
    if (req.url === '/api/claude-code/sessions?light=1') return void res.end(JSON.stringify([{ id: 'peer-1', agentId: 'pa', repoId: 'r', cwd: '/w', title: 'Linux work', prompt: 'p', state: 'idle', live: true, files: [], origin: 'user' } satisfies Partial<CodeSession>]))
    if (req.url === '/api/claude-code/sessions/peer-1/stop' && req.method === 'POST') return void res.end('{"ok":true}')
    res.statusCode = 404; res.end('{}')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    x.ctx.store<Record<string, unknown>>('claude_code_peers').put({ id: 'p1', name: 'Linux box', url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, tokenSealed: seal(x.ctx.cfg.dataRoot, 'peer-token'), pairedAt: Date.now() })
    const p = await x.prepare(x.bot, { action: 'end', session: 'Linux work' })
    assert.equal(p._end, true); assert.equal(x.summary(p), 'End "Linux work" (on Linux box)?')
    assert.match(await x.run(x.bot, { action: 'end', session: 'peer-1' }), /Not ended: .*Linux box.*approval card/)
    assert.ok(!hits.some((h) => h.includes('/stop')), 'nothing reached the other server without the card')
    const out = await x.run(x.bot, { action: 'end', session: 'peer-1' }, 'approval')
    assert.match(out, /Ended "Linux work" \(was idle\) on Linux box\./)
    assert.ok(hits.includes('POST /api/claude-code/sessions/peer-1/stop Bearer peer-token'), hits.join('\n'))
    assert.equal(sessions(x.ctx).get('peer-1'), undefined, 'no local copy was made or changed')
  } finally { srv.close() }
})

t('an offline peer is reported, not ended', [], async (x) => {
  x.ctx.store<Record<string, unknown>>('claude_code_peers').put({ id: 'p1', name: 'Linux box', url: 'http://127.0.0.1:9', tokenSealed: seal(x.ctx.cfg.dataRoot, 'peer-token'), pairedAt: Date.now() })
  assert.match(await x.run(x.bot, { action: 'end', session: 'nothing here' }), /^Not ended: No session matches/)
})

t('the action enum offers end and the stop alias; the model cannot forge the card class', [], async (x) => {
  const code = codeTools.find((d) => d.name === 'code')!
  assert.ok(((code.properties as Record<string, { enum?: string[] }>).action!.enum ?? []).includes('end'))
  assert.match(String(code.description), /ENDS the session/)
  const s = x.put({ title: 'Mine', state: 'idle' })
  const p = await x.prepare(x.bot, { action: 'end', session: s.id, _end: true, _endQ: 'End the world?', _sensitive: 'override' })
  assert.equal(p._end, undefined); assert.equal(p._endQ, undefined)
})
