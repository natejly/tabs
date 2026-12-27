import { SETTINGS_PATHS } from '@tabs/protocol'
import { NEEDS_UNATTENDED_MODEL } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { proactivityOf } from '../../agents.js'
import { repeatedErrors, wakeRuns } from '../../errors.js'
import { resolveClaudeCli } from '../claude-code/cli.js'
import { repoNames } from '../claude-code/repos.js'
import { sessions as codeSessions } from '../claude-code/store.js'
import { accounts, invalidId, needsGrant, permsOf } from '../google/client.js'
import { backupStale, leftOutWhy } from '../backup/index.js'
import { hasModelRoute } from '../onboarding/models.js'
import { lastBackupProblem } from '../../db.js'
import { copyDate } from './restored.js'
import { CtxWeakMap } from '../../rawctx.js'
import { freeBytes } from '../../uploads/blobs.js'
import { DISK_BACKUP_MIN_FREE, DISK_WARN_FREE, GB } from '../../uploads/limits.js'

/** `parts`: what makes up this finding; a new part re-alerts just like a new id. */
export interface Finding { id: string; title: string; summary: string; parts?: string[]; /** A button on the morning card: label and the in-app link it follows (only what `navigable` in inbox.ts lets through). */ go?: { label: string; navigate: string }; /** Something not set up yet (not broken): held back on a fresh install, see `forOwner`. */ setup?: boolean }

export interface Bins { claude: boolean }

export const probeBins = (): Bins => {
  let claude = false
  try { claude = !!resolveClaudeCli() } catch { claude = false }
  return { claude }
}

export type DiskBand = 'ok' | 'low' | 'critical'
const bandOf = (free: number): DiskBand => (free < DISK_BACKUP_MIN_FREE ? 'critical' : free < DISK_WARN_FREE ? 'low' : 'ok')
export const diskBand = (ctx: Ctx): DiskBand => bandOf(freeBytes(ctx.cfg.dataRoot))

const googleUsed = (ctx: Ctx): boolean => accounts(ctx).list().length > 0 || ctx.agents.list().some((a) => a.plugins?.includes('google'))

/** Coding counts as in use once a repo is set up or a session was ever started: a missing CLI is only a problem for someone who uses it. */
const codingUsed = (ctx: Ctx): boolean => repoNames(ctx).length > 0 || codeSessions(ctx).list().length > 0

/** What is broken or about to break. Empty when every checked connection is fine. */
export function collectHealth(ctx: Ctx, bins: Bins): Finding[] {
  const out: Finding[] = []
  if (googleUsed(ctx)) {
    const rows = accounts(ctx).list()
    if (!rows.length) {
      const go = { label: 'Connect Google', navigate: 'connect:google' }
      out.push({ id: 'gmail', title: 'Gmail is not connected', summary: `Fix: open ${SETTINGS_PATHS.google} and sign in to Google.`, go, setup: true })
      out.push({ id: 'calendar', title: 'Calendar is not connected', summary: `Fix: open ${SETTINGS_PATHS.google} and sign in to Google.`, go, setup: true })
    } else for (const a of rows) {
      if (a.invalid) {
        if (ctx.inbox.get(invalidId(a.id))) continue // the sign-in-again card is already open in chat
        out.push({ id: `google:${a.id}`, title: `Google sign-in for ${a.email} expired`, summary: `Fix: open ${SETTINGS_PATHS.google} and sign in to that account again.`, go: { label: 'Sign in again', navigate: `connect:google:${encodeURIComponent(a.id)}` } })
        continue
      }
      const p = permsOf(a)
      if (p.gmail === 'off') out.push({ id: `gmail:${a.id}`, title: `Gmail is off for ${a.email}`, summary: `Fix: turn Gmail on for this account in ${SETTINGS_PATHS.google}.`, go: { label: 'Open Google', navigate: 'connect:google' } })
      if (p.calendar === 'off') out.push({ id: `calendar:${a.id}`, title: `Calendar is off for ${a.email}`, summary: `Fix: turn Calendar on for this account in ${SETTINGS_PATHS.google}.` })
      if (needsGrant(a) && p.gmail !== 'off' && p.calendar !== 'off') out.push({ id: `grant:${a.id}`, title: `Google access for ${a.email} is about to break`, summary: `Some scopes are not granted yet. Fix: grant access in ${SETTINGS_PATHS.google}.`, go: { label: 'Grant access', navigate: `connect:google:${encodeURIComponent(a.id)}` } })
    }
  }
  if (!bins.claude && codingUsed(ctx)) out.push({ id: 'claude', title: 'Claude CLI is missing', summary: 'Fix: install the claude CLI, or set its path in Settings.', go: { label: 'Open Claude Code', navigate: 'connect:claude-code' }, setup: true })
  const model = ctx.settings.globalModel()
  // Pasted API keys are gone: the routes are the Claude plan, ChatGPT, a local server, Cursor and Grok; the fix names them all.
  if (!hasModelRoute(ctx)) out.push({ id: 'model', title: 'No model is connected', summary: `Fix: turn on the Claude plan, sign in with ChatGPT, start a local model server, or turn on Cursor or Grok in ${SETTINGS_PATHS.connect}. The current model is ${model || 'not set'}.`, go: { label: 'Open Models', navigate: 'settings:models' }, setup: true })
  const copy = copyFinding(ctx)
  if (copy) out.unshift(copy)
  // No Mac row: it has nowhere useful to send the owner (pairing happens in the Tabs app itself), and every row on the card needs a button.
  const free = freeBytes(ctx.cfg.dataRoot), band = bandOf(free)
  // First: the inbox summary is capped, and a full disk is the one that can crash the app.
  if (band !== 'ok') out.unshift({ id: 'disk', parts: [band], title: 'Disk is almost full', summary: `${(free / GB).toFixed(1)} GB free.${band === 'critical' ? ' Automatic backups are paused until 2 GB is free.' : ''} Fix: delete files you no longer need, or empty the Trash.`, go: { label: 'Open Settings', navigate: 'settings:data' } })
  if (backupStale(ctx)) out.push({ id: 'backup-stale', title: 'Backups have stopped working', summary: 'No backup has finished in over twice the set interval. Fix: open Backups in Settings and check the last run.', go: { label: 'Open Backups', navigate: 'settings:data#apps.view.backup' } })
  const left = leftOutWhy(ctx)
  // No count or names: they change from run to run, and every new text is told again.
  if (left.length) out.push({ id: 'backup-left-out', parts: left, title: 'Backups leave some files out', summary: `The last one has no copy of ${left.map((w) => (w === 'large' ? 'files over 2 GB' : 'files it could not read')).join(' or ')}. Fix: see which in ${SETTINGS_PATHS.backups}, and copy them yourself.`, go: { label: 'Open Backups', navigate: 'settings:data#apps.view.backup' } })
  out.push(...tampered(ctx))
  // Quiet background failures that keep happening; one per scope, and the message is a part so a different failure re-alerts.
  for (const r of repeatedErrors()) out.push({ id: `repeat:${r.scope}`, parts: [r.msg], title: `${r.scope} keeps failing`, summary: `"${r.msg.slice(0, 160)}" happened ${r.count} times in the last 24 hours. Fix: see ${SETTINGS_PATHS.recentErrors}.`, go: { label: 'Open errors', navigate: 'settings:advanced/server' } })
  // With no model route at all, the 'No model is connected' row above already says what to do; naming the jobs on top of it only adds noise.
  const jobs = hasModelRoute(ctx) ? unattendedJobs(ctx) : []
  if (jobs.length) {
    const names = jobs.slice(0, 3).map((j) => j.label).join(', ') + (jobs.length > 3 ? ', ...' : '')
    out.push({ id: 'unattended', parts: jobs.map((j) => j.part), title: jobs.length === 1 ? "1 background job can't run on its Bot's model" : `${jobs.length} background jobs can't run on their Bots' models`, summary: `${names}. Fix: turn on the Claude plan in ${SETTINGS_PATHS.connect}, move the Bot to a ChatGPT or local model, or turn the job off.`, go: { label: 'Open Models', navigate: 'settings:models' } })
  }
  // Resume leaves Stop-all pauses in place on purpose (E29); this only reminds, it never resumes. While halted the owner knows.
  const stopped = ctx.settings.get().halted ? [] : ctx.scheduler.list().filter((r) => !r.internal && r.paused && r.pausedBy === 'halt')
  if (stopped.length) {
    const names = stopped.slice(0, 3).map((r) => r.name).join(', ') + (stopped.length > 3 ? ', ...' : '')
    // First: the inbox summary is capped, and this is the one with a button.
    out.unshift({ id: 'halt-paused-routines', parts: stopped.map((r) => r.id), title: stopped.length === 1 ? '1 routine is still paused by Stop all' : `${stopped.length} routines are still paused by Stop all`, summary: `${names}. Fix: resume them in ${SETTINGS_PATHS.stopAll}.`, go: { label: 'Open Safety', navigate: 'settings:safety' } })
  }
  return out
}

/**
 * The daily copy of the database: damage in it, or no new copy. No button: the way back is outside the app. It names the background service because a server that
 * is still running keeps the moved file open, and what it saves there is gone at its next start. Short: the Bot gets 300 characters of title and text.
 */
function copyFinding(ctx: Ctx): Finding | undefined {
  const p = lastBackupProblem(ctx.db), root = ctx.cfg.dataRoot
  if (!p) return
  const newest = p.backupAt ? `Newest good copy: ${copyDate(ctx, p.backupAt)}.` : p.unchecked ? 'No good copy was found, but some could not be checked.' : 'There is no good copy.'
  const disk = `Fix: check that the disk with ${root} works. Tabs tries again every hour.`
  if (!p.damaged) return { id: 'db-copy', parts: ['failed'], title: 'The daily copy of the database failed', summary: `"${p.error.slice(0, 80)}". ${newest} ${disk}` }
  return {
    id: 'db-copy', parts: ['damaged'], title: 'The database may be damaged',
    summary: `Its daily copy failed a check. ${newest} ${p.backupAt ? `Fix: to use it, quit Tabs and its background service, move ${root}/server.db elsewhere and start Tabs again. Anything newer is lost.` : p.unchecked ? disk : `Fix: restore an earlier backup in ${SETTINGS_PATHS.safety}, if you have one.`}`,
  }
}

/** Armed heartbeats and active routines whose Bot's model refuses unattended turns. Reminders never call the model. Cheap: no probing. */
function unattendedJobs(ctx: Ctx): { part: string; agentId: string; label: string }[] {
  const out: { part: string; agentId: string; label: string }[] = []
  for (const a of ctx.agents.list()) if (a.kind === 'bot' && proactivityOf(a).heartbeat.enabled && !wakeRuns(ctx, a.id, 'heartbeat')) out.push({ part: `heartbeat:${a.id}`, agentId: a.id, label: `${a.name} heartbeat` })
  for (const r of ctx.scheduler.list()) if (!r.internal && r.state === 'active' && !r.paused && !r.reminder && !wakeRuns(ctx, r.agentId, 'routine')) out.push({ part: `routine:${r.id}`, agentId: r.agentId, label: r.name })
  return out
}

const flagged = new CtxWeakMap<Set<string>>()
/** Pinned things that no longer match what the owner approved. They are already refused silently; this is the warning. */
function tampered(ctx: Ctx): Finding[] {
  const out: Finding[] = []
  for (const m of ctx.plugins.list()) {
    if (ctx.plugins.status(m).state !== 'needs_review') continue // packages: files off their sha256; MCP servers: tool list changed
    out.push({ id: `review:${m.id}`, title: `${m.name} changed since you approved it`, summary: `It is switched off until you review it. Fix: open ${SETTINGS_PATHS.connections} and review the changes, or remove it.`, go: { label: 'Open Connections', navigate: 'settings:connections' } })
  }
  ctx.skills.list().forEach((s) => ctx.skills.verified(s.name)) // re-pins so a changed folder shows as such
  const seen = flagged.get(ctx) ?? new Set<string>()
  flagged.set(ctx, seen)
  const now = new Set<string>()
  for (const s of ctx.skills.list().filter((x) => x.status === 'changed')) {
    now.add(s.name)
    if (!seen.has(s.name)) ctx.audit.log('skill_integrity_failed', undefined, { name: s.name })
    out.push({ id: `skill:${s.name}`, title: `Skill ${s.name} changed since you approved it`, summary: `It is not used until you review it. Fix: open ${SETTINGS_PATHS.skills} and review the changes, or remove it.`, go: { label: 'Open Connections', navigate: 'settings:connections' } })
  }
  flagged.set(ctx, now)
  return out
}

const DAY = 86_400_000
/**
 * What the owner sees: on a fresh install (first Bot under a day old and nobody has written to a Bot yet) the setup-type findings wait,
 * so the first screen is not a list of problems; real errors (something configured that broke) always show.
 */
export function forOwner(ctx: Ctx, findings: Finding[], now = Date.now()): Finding[] {
  const agents = ctx.agents.list()
  const since = Math.min(now, ...agents.map((a) => a.createdAt ?? now))
  if (now - since >= DAY || agents.some((a) => ctx.tx.lastUserText(a.id) !== '')) return findings
  return findings.filter((f) => !f.setup)
}

/** "Fix: open X." reads as "Open X." under the sentence it fixes. */
export const hintOf = (summary: string): string => summary.replace(/Fix: (.)/, (_m, c: string) => c.toUpperCase())

const ITEM = 'health:daily'
export const RESUME_HALT = 'resume-halt-paused'
interface HealthState { id: string; tokens: string[]; gen: number }

/**
 * Inbox only when something is wrong. A clean check removes the item.
 * The revision is `gen:tokens`; gen goes up only when a token appears that the stored set lacked. Sorted ids alone would repeat after a
 * finding is fixed and breaks again (no re-alert), and tokens kept in memory would be lost on restart. No stored row: all tokens are new.
 */
export function publishHealth(ctx: Ctx, findings: Finding[]): void {
  const state = ctx.store<HealthState>('health_state')
  if (!findings.length) { ctx.inbox.retract(ITEM); state.del('findings'); return }
  const main = ctx.agents.list().find((a) => a.isMain)
  if (!main) return
  const tokens = findings.flatMap((f) => (f.parts?.length ? f.parts.map((p) => `${f.id}:${p}`) : [f.id])).sort()
  const prev = state.get('findings')
  const added = !prev || tokens.some((t) => !prev.tokens.includes(t))
  const gen = (prev?.gen ?? 0) + (added ? 1 : 0)
  const fresh = `${gen}:${tokens.join(',')}`
  const revision = added ? fresh : ctx.inbox.get(ITEM)?.revision ?? fresh
  state.put({ id: 'findings', tokens, gen })
  const title = findings.length === 1 ? findings[0]!.title : `${findings.length} things need a look`
  const summary = findings.map((f) => `${f.title}. ${f.summary}`).join(' ')
  // The desktop draws these as a checklist (a sentence, what to do, a button) instead of the run-on summary.
  const items = findings.map((f) => ({ text: f.title, hint: hintOf(f.summary), ...(f.go ? { label: f.go.label, navigate: f.go.navigate } : {}) }))
  const resume = findings.some((f) => f.id === 'halt-paused-routines')
  ctx.inbox.publish({
    id: ITEM, pluginId: 'health', agentId: main.id, kind: 'info', title, summary, items, href: `chat/${main.id}`, revision,
    ...(findings.some((f) => f.id === 'unattended') ? { fix: { code: NEEDS_UNATTENDED_MODEL } } : {}),
    ...(resume ? { actionable: true, actions: [{ id: RESUME_HALT, label: 'Resume routines', style: 'primary' as const, ownerOnly: true }] } : { actionable: false }),
  })
}

/**
 * Re-run the check after Resume. `/api/resume` lifts the halt before it unpauses routines (and the app asks first), so the run waits
 * `delayMs`, else it would report routines as still paused that are about to be resumed. Also on routine changes while the row offers Resume.
 */
export function watchResume(ctx: Ctx, run: () => void, delayMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => { if (!ctx.settings.get().halted) run() }, delayMs)
    timer.unref()
  }
  let wasHalted = ctx.settings.get().halted
  const off = ctx.hub.subscribe((channel, payload) => {
    if (channel === 'settings') { const h = !!(payload as { halted?: boolean }).halted; if (wasHalted && !h) schedule(); wasHalted = h }
    else if (channel === 'routine' && ctx.inbox.get(ITEM)?.actions?.some((a) => a.id === RESUME_HALT)) schedule()
  })
  return () => { off(); clearTimeout(timer) }
}

/** Re-run the full check (it spawns probes, and publishHealth replaces the whole item) only when the disk band or the daily copy's finding changes. Not gated on halted. */
export function watchDisk(ctx: Ctx, run: () => void, everyMs: number): () => void {
  const now = () => `${diskBand(ctx)} ${copyFinding(ctx)?.parts}`
  let known = now()
  const t = setInterval(() => { const b = now(); if (b !== known) { known = b; run() } }, everyMs)
  t.unref()
  return () => clearInterval(t)
}

/**
 * Re-run the check when a Bot's model change (or a new job) makes a background job unrunnable, (the card that publishes names the fix).
 * `known` is updated before posting: the notice touches the agent, which re-enters this handler.
 */
export function watchUnattended(ctx: Ctx, run: () => void, delayMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const parts = (jobs: { part: string }[]) => jobs.map((j) => j.part).sort().join(',')
  let known = unattendedJobs(ctx)
  const off = ctx.hub.subscribe((channel) => {
    if (channel !== 'agent' && channel !== 'routine' && channel !== 'settings') return
    const jobs = unattendedJobs(ctx)
    if (parts(jobs) === parts(known)) return
    known = jobs
    // No chat line: the health card the re-run posts carries the Background model picker, and a failed routine posts its own card.
    clearTimeout(timer)
    timer = setTimeout(() => { if (!ctx.settings.get().halted) run() }, delayMs)
    timer.unref()
  })
  return () => { off(); clearTimeout(timer) }
}
