/**
 * Manual check: the REAL `claude` CLI under the interactive (pty) runner, in a throwaway repo and throwaway data root.
 * Run: node --import tsx scripts/qa-real-claude.ts   (needs a signed-in `claude`; spends a few cents)
 * Walks start -> ready -> reply -> permission prompt answered -> steer mid-run -> stop -> resume -> report to the Bot.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FakeClaude, makeCtx } from '../src/testutil.js'
import { env as runnerEnv, create, resume, steer, stop } from '../src/plugins/claude-code/runner.js'
import { events, saveConfig, config, sessions } from '../src/plugins/claude-code/store.js'
import { termSnapshot, termEntry } from '../src/plugins/claude-code/term.js'

setTimeout(() => { console.log('GLOBAL TIMEOUT'); process.exit(2) }, 420_000).unref()
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a)
const wait = async (what: string, cond: () => boolean, ms: number) => {
  const end = Date.now() + ms
  while (!cond()) { if (Date.now() > end) throw new Error(`timeout: ${what}`); await new Promise((r) => setTimeout(r, 250)) }
  log('ok', what)
}
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-cc-repo-'))
const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' })
git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n'); git('add', '.'); git('-c', 'user.email=a@b.c', '-c', 'user.name=qa', 'commit', '-qm', 'init')

const { ctx, cleanup } = makeCtx(new FakeClaude([]))
const agentId = ctx.agents.ensureMain().id
saveConfig(ctx, { ...config(ctx), repos: [{ id: 'r1', path: repo, label: 'qa', base: 'main' }], interactive: true, auth: 'cli', maxBudgetUsd: 1 })
const reports: string[] = []
const origReport = runnerEnv.report
runnerEnv.report = (c, s, what) => { reports.push(what); log('REPORT to bot:', what); origReport(c, s, what) }

let id = ''
try {
  const s = await create(ctx, { agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'Use the Write tool to create a.txt containing hi, then (separately) b.txt containing hi, then reply with the single word DONE1.', title: 'qa task' } as never) as { id: string }
  id = s.id
  const rec = () => sessions(ctx).get(id)!
  const pty = () => termEntry(ctx, id)
  log('started', id, 'state', rec().state, 'step', rec().step, 'pty?', !!pty()?.write)
  // trust prompt / permission prompt: answer the trust prompt (Down, Enter: it defaults to No) and permission prompts (Enter = Yes, once); log each.
  let answered = 0, sawReady = false, steered = false
  const end = Date.now() + 240_000
  while (Date.now() < end && !(steered && rec().state === 'idle' && /STEERED/i.test(rec().lastText ?? ''))) {
    const r = rec()
    if (r.step && r.step !== 'Starting' && !sawReady) { sawReady = true; log('READY (left Starting): step =', r.step, 'sdk session', r.sdkSessionId) }
    if (r.state === 'waiting') { log('WAITING:', r.step, JSON.stringify(termSnapshot(ctx, id).text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ' ').slice(-250))); answered++; if (/trust/i.test(r.step ?? '')) { await new Promise((x) => setTimeout(x, 2000)); pty()?.write?.('\x1b[B'); await new Promise((x) => setTimeout(x, 700)) } pty()?.write?.('\r')
      if (!steered && !/trust/i.test(r.step ?? '')) { steered = true; await new Promise((x) => setTimeout(x, 800)); log('steering mid-turn right after approval'); await steer(ctx, id, 'Also end your final reply with the word STEERED.') }
      await new Promise((x) => setTimeout(x, 4000)) }
    if (!steered && answered >= 2 && r.state === 'running') {
      steered = true; log('steering mid-run, step =', r.step)
      await steer(ctx, id, 'Also end your final reply with the word STEERED.')
    }
    await new Promise((x) => setTimeout(x, 500))
  }
  const r = rec()
  log('state', r.state, 'answered prompts', answered, 'steered', steered, 'lastText', JSON.stringify(r.lastText))
  log('b.txt exists in worktree:', fs.existsSync(path.join(r.cwd, 'b.txt')))
  log('TERM TAIL', JSON.stringify(termSnapshot(ctx, id).text.replace(/\x1b\[[0-9;?<>]*[A-Za-z]/g, ' ').replace(/\x1b\][^\x07]*\x07/g, '').slice(-1800)))
  await stop(ctx, id); await wait('stopped', () => !rec().live, 30_000); log('after stop state', rec().state)
  const before = reports.length
  await resume(ctx, id, 'Reply with the single word RESUMED, no tools.', true)
  await wait('resumed turn idle', () => rec().state === 'idle' && /RESUMED/i.test(rec().lastText ?? ''), 120_000)
  log('resume lastText', JSON.stringify(rec().lastText), 'reports after resume', reports.slice(before))
  log('events', events(ctx, id, 0, 1000).map((e) => e.kind).join(','))
  console.log('RESULT', JSON.stringify({ ready: sawReady, answered, steered, reports, finalState: rec().state }))
} finally {
  if (id) await stop(ctx, id).catch(() => {})
  runnerEnv.report = origReport
  cleanup()
  fs.rmSync(repo, { recursive: true, force: true })
  process.exit(0)
}
