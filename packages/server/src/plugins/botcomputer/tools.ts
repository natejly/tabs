import fs from 'node:fs'
import path from 'node:path'
import { S, str, optNum, type ToolDef } from '../../tools/types.js'
import { CARD_MAX, cloneForBot, execForBot, gitBranch, limitHit, msUsedToday, prCommand, procView, protectedCheck, queueAction } from './exec.js'
import { diskUsage, ensureHome, homeOf, resolveIn } from './home.js'
import { remoteInfoOf, syncRemote } from './remote.js'
import { sandboxAvailable, procsOf, running, stopProc, tailOf, logFile } from './procs.js'
import { AUTONOMY } from './policy.js'
import { actionsOf, logActivity, settingsOf } from './state.js'

const MB = 1024 * 1024
export function statusOf(ctx: Parameters<NonNullable<ToolDef['when']>>[0], agentId: string) {
  const s = settingsOf(ctx, agentId)
  const home = homeOf(ctx, agentId)
  const u = fs.existsSync(home) ? diskUsage(home) : { bytes: 0, files: 0, capped: false }
  const rm = remoteInfoOf(agentId)
  return {
    host: rm ? { name: rm.host, error: rm.error ?? null } : null,
    home: rm?.home || home, autonomy: s.autonomy, autonomyLabel: AUTONOMY[s.autonomy].label, isolation: rm ? rm.isolation : sandboxAvailable() ? 'sandbox' : 'policy',
    diskMb: rm ? rm.diskMb : Math.round(u.bytes / MB), quotaMb: s.quotaMb, minutesToday: Math.round(msUsedToday(ctx, agentId) / 60_000), dailyMinutes: s.dailyMinutes, dailyUsd: s.dailyUsd,
    spentUsd: Number((ctx.usage.spentToday().perBot[agentId] ?? 0).toFixed(4)), paused: s.paused ?? null,
    processes: running(ctx, agentId).map((r) => procView(ctx, r)), pending: actionsOf(ctx).list(agentId).filter((a) => a.status === 'pending').length,
  }
}

const sid = (c: { t: { agent: { id: string } } }): string => c.t.agent.id
export const botComputerTools: ToolDef[] = [
  {
    name: 'computer_status', readOnly: true,
    description: 'Your own computer: where its home folder is, how much disk and run time you have used, your autonomy level, what is running and what is waiting on the owner.',
    properties: {}, required: [], summary: () => 'Check my computer',
    async run(_i, c) { await syncRemote(c.ctx, sid(c)); return JSON.stringify(statusOf(c.ctx, sid(c)), null, 1) },
  },
  {
    name: 'ws_run', strictLast: true,
    description: 'Run a shell command on your own computer (a folder only you can use; your HOME). Commands that could affect anything outside it (push to main, send a message, delete elsewhere, spend money, use the owner\'s accounts) are not run: they are queued for the owner and you are told. Foreground by default (up to 9 minutes); background:true starts a long process that keeps running when the app is closed.',
    properties: { command: S('Shell command'), cwd: S('Folder inside your home, e.g. "repos/app" (default: home)'), background: { type: 'boolean', description: 'Start it and return at once' }, timeout_sec: { type: 'number', description: 'Foreground limit in seconds (default 120)' } },
    required: ['command'],
    summary: (i) => `Run on my computer: ${String(i.command ?? '').slice(0, 100)}`,
    async run(i, c) { return execForBot(c.ctx, { agentId: sid(c), command: str(i.command, 'command'), cwd: typeof i.cwd === 'string' ? i.cwd : undefined, bg: i.background === true, timeoutSec: optNum(i.timeout_sec), tainted: c.turn.tainted || !!c.readBefore || c.source === 'routine' }, c.signal) },
  },
  {
    name: 'ws_clone', strictLast: true,
    description: 'Clone a git repository into repos/<name> on your computer (https URL, a path inside your home, or a local repository the owner allowed). Then work on a branch named bot/<topic> and use ws_run with cwd.',
    properties: { source: S('https URL or local path'), name: S('Folder name under repos/ (default: the repository name)') }, required: ['source'],
    summary: (i) => `Clone ${String(i.source ?? '').slice(0, 100)} onto my computer`,
    async run(i, c) { return cloneForBot(c.ctx, { agentId: sid(c), source: str(i.source, 'source'), name: typeof i.name === 'string' ? i.name : undefined, tainted: c.turn.tainted || !!c.readBefore || c.source === 'routine' }, c.signal) },
  },
  {
    name: 'ws_pr_open', strictLast: true,
    description: 'Ask to open a pull request from a branch of a clone on your computer. It uses the owner\'s GitHub sign-in, so it is queued for their approval and runs only when they approve. The branch must not be a protected one (main, master, build, release...); name it bot/<topic>.',
    properties: { repo: S('Clone folder, e.g. "repos/app"'), title: S('PR title'), body: S('PR description: what changed and how you checked it'), base: S('Branch to merge into (default main)') }, required: ['repo', 'title', 'body'],
    summary: (i) => `Open a PR: ${String(i.title ?? '').slice(0, 100)}`,
    async run(i, c) {
      const id = sid(c)
      const s = settingsOf(c.ctx, id)
      const paused = limitHit(c.ctx, id)
      if (paused) throw new Error(paused)
      if (s.autonomy === 'report') throw new Error('Not allowed: you only report, so you cannot open pull requests.')
      const cwd = resolveIn(ensureHome(c.ctx, id, c.t.agent.name), str(i.repo, 'repo'))
      const branch = gitBranch(cwd)
      if (!branch) throw new Error('That folder is not a git clone on a branch.')
      if (protectedCheck(branch, s)) throw new Error(`You are on ${branch}, a protected branch. Make a branch (git switch -c bot/<topic>) and commit there first.`)
      const title = str(i.title, 'title').slice(0, 200)
      const base = typeof i.base === 'string' && i.base ? i.base : 'main'
      let body = str(i.body, 'body').slice(0, 6000), raw = body
      while (prCommand(branch, base, title, body).length > CARD_MAX && raw.length > 0) { raw = raw.slice(0, Math.floor(raw.length * 0.9)); body = `${raw}\n\n[Description cut to fit the approval card.]` } // the card holds the whole command: a long description is cut visibly here, not refused
      const q = queueAction(c.ctx, { agentId: id, kind: 'pr_open', command: prCommand(branch, base, title, body), cwd, risk: 'credentials', why: `Pushes ${branch} and opens a PR with your GitHub sign-in`, title: `Open PR: ${title.slice(0, 80)}`, tainted: c.turn.tainted || c.source === 'routine' })
      return `Queued as request ${q.id.slice(0, 8)}: the owner approves it (it does not expire). I will not push anything myself.`
    },
  },
  {
    name: 'computer_processes', strictLast: true, readOnly: true,
    description: 'List the processes on your computer, or read the end of one process\'s output by id.',
    properties: { id: S('Process id (or its first 8 characters) to read output from') }, required: [], summary: () => 'List my processes',
    async run(i, c) {
      await syncRemote(c.ctx, sid(c))
      const all = procsOf(c.ctx).list(sid(c)).sort((a, b) => b.startedAt - a.startedAt)
      if (typeof i.id === 'string' && i.id) {
        const r = all.find((x) => x.id === i.id || x.id.startsWith(i.id as string))
        return r ? `${r.status} (pid ${r.pid})\n${tailOf(logFile(c.ctx, r))}` : 'No such process.'
      }
      return JSON.stringify(all.slice(0, 20).map((r) => procView(c.ctx, r)), null, 1)
    },
  },
  {
    name: 'computer_stop', strictLast: true,
    description: 'Stop one of your background processes by id.',
    properties: { id: S('Process id (or its first 8 characters)') }, required: ['id'], summary: (i) => `Stop process ${String(i.id ?? '').slice(0, 8)}`,
    async run(i, c) {
      const id = str(i.id, 'id')
      const r = procsOf(c.ctx).list(sid(c)).find((x) => x.id === id || x.id.startsWith(id))
      if (!r) return 'No such process.'
      logActivity(c.ctx, sid(c), 'stop', `Stopped ${r.command.slice(0, 80)}`)
      return stopProc(c.ctx, r.id, 'bot') ? 'Stopping it.' : 'It was not running.'
    },
  },
  {
    name: 'computer_note', strictLast: true,
    description: 'Add a line to your activity log, which becomes the owner\'s "While you were away" digest. Say what you found or did in plain words (what changed, what you fixed, what needs them). Use it at the end of every unattended piece of work.',
    properties: { text: S('One or two plain sentences'), important: { type: 'boolean', description: 'Include it in the digest (default true)' } }, required: ['text'],
    summary: (i) => `Note: ${String(i.text ?? '').slice(0, 100)}`,
    async run(i, c) { logActivity(c.ctx, sid(c), 'note', str(i.text, 'text'), i.important !== false); return 'Logged.' },
  },
]

/** Where a path inside the Bot's home sits, for the Computer screen's folder line. */
export const rel = (ctx: Parameters<typeof homeOf>[0], id: string, p: string): string => path.relative(homeOf(ctx, id), p)
