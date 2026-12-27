import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { InboxPublish } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { redactSecrets } from '../../redact.js'
import { errMsg, uid } from '../../util.js'
import { push } from '../notify/push.js'
import { diskUsage, ensureHome, forgetUsage, homeOf, resolveIn } from './home.js'
import { classify, isProtectedBranch, type RiskKind } from './policy.js'
import { hostedElsewhere, remoteInfoOf } from './remote.js'
import { cloneArgv, run, running, stopAll, tailOf, logFile, LIMITS, type ProcRec } from './procs.js'
import { actionsOf, logActivity, saveSettings, settingsOf, type BotComputer, type QueuedAction } from './state.js'

export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
const dayKey = (ctx: Ctx): string => ctx.usage.today()

// ---- wall-clock accounting: minutes of command run time per Bot per day ----
const minKey = (ctx: Ctx, id: string): string => `bc_ms:${id}:${dayKey(ctx)}`
export const msUsedToday = (ctx: Ctx, id: string): number => Number(kvGet(ctx.db, minKey(ctx, id)) ?? 0)
export function addMs(ctx: Ctx, id: string, ms: number): void { kvSet(ctx.db, minKey(ctx, id), String(msUsedToday(ctx, id) + Math.max(0, Math.round(ms)))) }

/** Why this Bot may not act right now (computer time or disk), or undefined. A hit pauses it, notifies the owner once, and stops its processes. */
export function limitHit(ctx: Ctx, agentId: string, now = Date.now()): string | undefined {
  const s = settingsOf(ctx, agentId)
  const day = dayKey(ctx)
  if (s.paused && s.paused.day !== day && s.paused.reason !== 'disk') saveSettings(ctx, { ...s, paused: undefined }) // a new day lifts a pause for time; a full disk stays until it is fixed
  const cur = settingsOf(ctx, agentId)
  let reason: NonNullable<BotComputer['paused']>['reason'] | undefined
  let line = ''
  if (cur.dailyMinutes > 0 && msUsedToday(ctx, agentId) >= cur.dailyMinutes * 60_000) { reason = 'minutes'; line = `used its ${cur.dailyMinutes} minutes of computer time for today` }
  else {
    const home = homeOf(ctx, agentId)
    const rm = remoteInfoOf(agentId)
    if (rm ? rm.diskMb > cur.quotaMb : fs.existsSync(home) && diskUsage(home, false, now).bytes > cur.quotaMb * 1024 * 1024) { reason = 'disk'; line = `its computer is over its ${cur.quotaMb} MB of disk` }
  }
  if (!reason) return cur.paused?.reason === 'disk' ? (saveSettings(ctx, { ...cur, paused: undefined }), undefined) : undefined
  if (!cur.paused || cur.paused.reason !== reason || cur.paused.day !== day) {
    saveSettings(ctx, { ...cur, paused: { reason, day, at: now } })
    stopAll(ctx, agentId, `paused: ${reason}`)
    if (reason !== 'disk') ctx.usage.pause(agentId) // routines and heartbeats skip until tomorrow
    const name = ctx.agents.get(agentId)?.name ?? 'A Bot'
    logActivity(ctx, agentId, 'budget', `Paused: ${line}`, true)
    ctx.inbox.publish({ id: `botcomputer:paused:${agentId}:${day}:${reason}`, pluginId: 'botcomputer', agentId, kind: 'info', title: `${name} paused`, summary: `${name} ${line}. ${reason === 'disk' ? 'Free some space or wipe its computer in Details.' : 'It resumes tomorrow, or raise the limit in Details.'}`, actionable: false, href: `chat/${agentId}` })
    void push(ctx, agentId, { title: `${name} paused`, message: `${name} ${line}.`, urgent: true }).catch(() => {})
  }
  return `This Bot is paused: it ${line}.`
}

const gitBranch = (cwd: string): string | undefined => { try { return execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, env: { PATH: process.env.PATH ?? '' } }).toString().trim() || undefined } catch { return undefined } }
export { gitBranch }

export interface ExecIn { agentId: string; command: string; cwd?: string; bg?: boolean; timeoutSec?: number; tainted: boolean; source?: string }

/** The longest command an approval card holds: the card shows all of it, and a longer one is refused rather than cut. */
export const CARD_MAX = 4000
/** Queue a risky action for the owner: durable, no timeout, a card in the inbox and a phone push. */
export function queueAction(ctx: Ctx, a: { agentId: string; kind: QueuedAction['kind']; command: string; cwd: string; risk: RiskKind; why: string; title: string; tainted: boolean }): QueuedAction {
  const command = redactSecrets(a.command)
  if (command.length > CARD_MAX) throw new Error(`That command is ${command.length} characters. The owner can read at most ${CARD_MAX} on the approval card, so it is not queued: put the steps in a script file in your folder and run the file.`)
  const rec: QueuedAction = { id: uid(), ...a, command, createdAt: Date.now(), status: 'pending' }
  actionsOf(ctx).put(rec)
  logActivity(ctx, a.agentId, 'queued', `Waiting for your OK: ${a.title} (${a.why})`, true)
  publishAction(ctx, rec)
  const name = ctx.agents.get(a.agentId)?.name ?? 'A Bot'
  void push(ctx, a.agentId, { title: `${name} needs you`, message: a.title.slice(0, 120), urgent: a.risk === 'push_protected' || a.risk === 'spend', click: `boathouse://chat/${a.agentId}`, id: `botaction:${rec.id}`, evenQuiet: true }).catch(() => {})
  return rec
}
export const publishAction = (ctx: Ctx, a: QueuedAction): void => void ctx.inbox.publish(actionItem(ctx, a))
/** Where an approved command runs, as plain fact for the card. Approved commands skip the sandbox on this computer (they use the owner's git and gh sign-in); on a linked computer they run in its sandbox only when it has one. */
const placeNote = (ctx: Ctx, agentId: string): string => {
  if (!hostedElsewhere(ctx, agentId)) return 'It runs on this computer outside the sandbox, with your own git and gh sign-in. Git runs no hooks or helper programs from the Bot\'s repositories. It can push to a web or ssh address, or to a folder on this computer that you allowed as a clone source. Other programs and scripts the command starts are not limited.'
  const iso = remoteInfoOf(agentId)?.isolation
  return iso === 'sandbox' ? 'It runs on the linked computer inside its sandbox.' : 'It runs on the linked computer with no sandbox, as the user that runs Tabs there.'
}
export function actionItem(ctx: Ctx, a: QueuedAction): InboxPublish {
  return ({
    id: `botaction:${a.id}`, pluginId: 'botcomputer', agentId: a.agentId, kind: 'approval', title: a.title, summary: `${a.why.replace(/\.$/, '')}. Command:\n${a.command}\n${placeNote(ctx, a.agentId)}${a.tainted ? ' The Bot had read content from outside (a watch event) before it asked.' : ''}`,
    actionable: a.status === 'pending', href: `chat/${a.agentId}`,
    actions: [{ id: 'approve', label: 'Approve', style: 'primary', ownerOnly: true }, { id: 'deny', label: 'Deny', style: 'danger', ownerOnly: true }],
    createdAt: a.createdAt,
  })
}

export async function decideAction(ctx: Ctx, id: string, decision: 'approve' | 'deny'): Promise<QueuedAction> {
  const a = actionsOf(ctx).get(id)
  if (!a) throw new Error('No such request')
  if (a.status !== 'pending') return a
  if (decision === 'deny') {
    const d = actionsOf(ctx).put({ ...a, status: 'denied', decidedAt: Date.now() })
    logActivity(ctx, a.agentId, 'denied', `You said no: ${a.title}`, true)
    ctx.inbox.retract(`botaction:${a.id}`)
    return d
  }
  actionsOf(ctx).put({ ...a, status: 'approved', decidedAt: Date.now() })
  logActivity(ctx, a.agentId, 'approved', `You approved: ${a.title}`, true)
  ctx.inbox.retract(`botaction:${a.id}`)
  try {
    const home = ensureHome(ctx, a.agentId, ctx.agents.get(a.agentId)?.name)
    const cwd = fs.existsSync(a.cwd) ? resolveIn(home, a.cwd) : home // the folder may have changed since it was asked for
    const r = await run(ctx, { agentId: a.agentId, command: a.command, cwd, timeoutMs: 300_000, ownerEnv: true })
    const ok = r.exitCode === 0
    const done = actionsOf(ctx).put({ ...actionsOf(ctx).get(id)!, status: ok ? 'done' : 'failed', result: r.output.slice(-600) })
    logActivity(ctx, a.agentId, a.kind === 'pr_open' && ok ? 'pr' : 'run', `${ok ? 'Done' : 'Failed'}: ${a.title}${a.kind === 'pr_open' && ok ? ` ${(r.output.match(/https?:\/\/\S+/) ?? [''])[0]}` : ''}`, true)
    return done
  } catch (e) {
    const done = actionsOf(ctx).put({ ...actionsOf(ctx).get(id)!, status: 'failed', result: errMsg(e) })
    logActivity(ctx, a.agentId, 'blocked', `Could not run: ${a.title} (${errMsg(e)})`, true)
    return done
  }
}

/** The Bot's `ws_run`. Returns the text the model sees. */
export async function execForBot(ctx: Ctx, i: ExecIn, signal?: AbortSignal): Promise<string> {
  const agent = ctx.agents.get(i.agentId)
  const paused = limitHit(ctx, i.agentId)
  if (paused) throw new Error(paused)
  const s = settingsOf(ctx, i.agentId)
  const home = ensureHome(ctx, i.agentId, agent?.name)
  const cwd = resolveIn(home, i.cwd ?? '.')
  const v = classify({ ctx, agentId: i.agentId, command: i.command, cwd, autonomy: s.autonomy, tainted: i.tainted, extraProtected: s.extraProtected, gitBranch })
  if (v.v === 'deny') { logActivity(ctx, i.agentId, 'blocked', `Blocked: ${i.command.slice(0, 120)} (${v.why})`, false); throw new Error(`Not allowed: ${v.why}`) }
  if (v.v === 'queue') {
    const q = queueAction(ctx, { agentId: i.agentId, kind: 'shell', command: i.command, cwd, risk: v.kind, why: v.why, title: `Run: ${i.command.slice(0, 100)}`, tainted: i.tainted })
    return `Not run. This needs the owner's OK (${v.why}). It is queued as request ${q.id.slice(0, 8)} and will run only if they approve; it does not expire. Carry on with other work and mention it in your report.`
  }
  if (running(ctx, i.agentId).filter((r) => r.bg).length >= LIMITS.bgPerBot && i.bg) throw new Error(`You already have ${LIMITS.bgPerBot} background processes. Stop one with computer_stop first.`)
  const started = Date.now()
  const r = await run(ctx, { agentId: i.agentId, command: i.command, cwd, bg: i.bg, timeoutMs: (i.timeoutSec ?? 120) * 1000 }, signal)
  addMs(ctx, i.agentId, Date.now() - started)
  forgetUsage(home)
  logActivity(ctx, i.agentId, 'run', `${i.bg ? 'Started' : 'Ran'} ${i.command.slice(0, 120)}${i.bg ? '' : ` (exit ${r.exitCode}${r.timedOut ? ', timed out' : ''})`}`, false)
  if (i.bg) return `Started in the background as ${r.rec.id.slice(0, 8)} (pid ${r.rec.pid}). It keeps running when the app is closed. Read its output with computer_processes {id}; stop it with computer_stop.`
  const out = r.output.trim()
  return `${r.timedOut ? 'Timed out and stopped.\n' : ''}exit ${r.exitCode}${out ? `\n${out}` : '\n(no output)'}`
}

export function procView(ctx: Ctx, r: ProcRec) { return { id: r.id, pid: r.pid, command: r.command, cwd: r.cwd, startedAt: r.startedAt, endedAt: r.endedAt ?? null, status: r.status, exitCode: r.exitCode ?? null, bg: r.bg, sandbox: r.sandbox, tail: r.status === 'running' ? tailOf(logFile(ctx, r), 600) : undefined } }

/** Clone a repo into the Bot's repos folder. Local sources must be inside the home or named by the owner; remote ones follow the network rule. */
export async function cloneForBot(ctx: Ctx, i: { agentId: string; source: string; name?: string; tainted: boolean }, signal?: AbortSignal): Promise<string> {
  const paused = limitHit(ctx, i.agentId)
  if (paused) throw new Error(paused)
  const agent = ctx.agents.get(i.agentId)
  const s = settingsOf(ctx, i.agentId)
  const home = ensureHome(ctx, i.agentId, agent?.name)
  const src = i.source.trim()
  const remote = /^(https?|git):\/\//i.test(src)
  if (/^(ssh:|ext:|[\w.-]+@[\w.-]+:)/i.test(src) || src.startsWith('-')) throw new Error('Only https:// or local repository sources are allowed.')
  let source = src
  if (!remote) {
    const abs = path.resolve(src)
    const owners = (s.cloneSources ?? []).map((p) => path.resolve(p))
    let own: string | undefined
    try { own = resolveIn(home, abs) } catch { /* not in the home */ }
    if (!own && !owners.includes(abs)) throw new Error('That path is not on your computer. Ask the owner to add it as a repository source.')
    source = own ?? abs
  } else if (s.autonomy === 'workspace' && i.tainted) {
    const q = queueAction(ctx, { agentId: i.agentId, kind: 'shell', command: `git clone ${shq(src)}`, cwd: home, risk: 'network', why: 'Cloning a new remote after reading untrusted content could carry data out', title: `Clone ${src.slice(0, 80)}`, tainted: true })
    return `Not cloned yet: queued for the owner (request ${q.id.slice(0, 8)}).`
  }
  const name = (i.name ?? path.basename(src).replace(/\.git$/, '')).replace(/[^\w.-]/g, '_').replace(/^[^\w]+/, '').slice(0, 60) || 'repo'
  const dest = path.join(home, 'repos', name)
  if (!hostedElsewhere(ctx, i.agentId) && fs.existsSync(dest)) throw new Error(`repos/${name} already exists. Use it, or pick another name.`)
  const argv = cloneArgv(source, name)
  const r = await run(ctx, { agentId: i.agentId, command: argv.map(shq).join(' '), argv, cwd: home, timeoutMs: 180_000, noSandbox: true }, signal)
  logActivity(ctx, i.agentId, 'run', `Cloned ${src.slice(0, 100)} into repos/${name} (exit ${r.exitCode})`, false)
  if (r.exitCode !== 0) throw new Error(`git clone failed:\n${r.output.slice(-800)}`)
  return `Cloned into repos/${name}. Work on a branch named bot/<topic>; use ws_run with cwd "repos/${name}".`
}

/** The push names the branch it updates, so that nothing in the clone (a setting, a branch that stands for another one) makes it a different one. */
export function prCommand(branch: string, base: string, title: string, body: string): string {
  return `git push -u origin ${shq(`refs/heads/${branch}:refs/heads/${branch}`)} && gh pr create --head ${shq(branch)} --base ${shq(base)} --title ${shq(title)} --body ${shq(body)}`
}
export const protectedCheck = (b: string, s: BotComputer): boolean => isProtectedBranch(b, s.extraProtected)
