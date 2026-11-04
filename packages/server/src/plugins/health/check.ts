import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { providerOf } from '../../providers/models.js'
import { resolveKey } from '../../providers/keys.js'
import { resolveClaudeCli } from '../claude-code/cli.js'
import { resolveCodexBin } from '../codex/run.js'
import { accounts, needsGrant, permsOf } from '../google/client.js'
import { CtxWeakMap } from '../../rawctx.js'

export interface Finding { id: string; title: string; summary: string }

const which = (bin: string): boolean => {
  const dirs = ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local/bin'), '/usr/bin']
  if (dirs.some((d) => { try { fs.accessSync(path.join(d, bin), fs.constants.X_OK); return true } catch { return false } })) return true
  try { return !!execFileSync('/usr/bin/which', [bin], { timeout: 2000, encoding: 'utf8' }).trim() } catch { return false }
}

export interface Bins { cursor: boolean; claude: boolean; /** Omitted = not probed, no finding. */ codex?: boolean }

export const probeBins = (): Bins => {
  let claude = false
  try { claude = !!resolveClaudeCli() } catch { claude = false }
  let codex = false
  try { codex = !!resolveCodexBin() } catch { codex = false }
  return { cursor: which('cursor-agent'), claude, codex }
}

const googleUsed = (ctx: Ctx): boolean => accounts(ctx).list().length > 0 || ctx.agents.list().some((a) => a.plugins?.includes('google'))

/** What is broken or about to break. Empty when every checked connection is fine. */
export function collectHealth(ctx: Ctx, bins: Bins): Finding[] {
  const out: Finding[] = []
  if (googleUsed(ctx)) {
    const rows = accounts(ctx).list()
    if (!rows.length) {
      out.push({ id: 'gmail', title: 'Gmail is not connected', summary: 'Fix: open Apps and sign in to Google.' })
      out.push({ id: 'calendar', title: 'Calendar is not connected', summary: 'Fix: open Apps and sign in to Google.' })
    } else for (const a of rows) {
      if (a.invalid) {
        out.push({ id: `google:${a.id}`, title: `Google sign-in for ${a.email} expired`, summary: 'Fix: open Apps and sign in to that account again.' })
        continue
      }
      const p = permsOf(a)
      if (p.gmail === 'off') out.push({ id: `gmail:${a.id}`, title: `Gmail is off for ${a.email}`, summary: 'Fix: turn Gmail on for this account in Apps.' })
      if (p.calendar === 'off') out.push({ id: `calendar:${a.id}`, title: `Calendar is off for ${a.email}`, summary: 'Fix: turn Calendar on for this account in Apps.' })
      if (needsGrant(a) && p.gmail !== 'off' && p.calendar !== 'off') out.push({ id: `grant:${a.id}`, title: `Google access for ${a.email} is about to break`, summary: 'Some scopes are not granted yet. Fix: grant access in Apps.' })
    }
  }
  if (!bins.cursor) out.push({ id: 'cursor', title: 'Cursor CLI is missing', summary: 'Fix: install cursor-agent and put it on PATH.' })
  if (!bins.claude) out.push({ id: 'claude', title: 'Claude CLI is missing', summary: 'Fix: install the claude CLI, or set its path in Settings.' })
  // Codex is optional: only a Bot that has the plugin turned on is told it is missing.
  if (bins.codex === false && ctx.agents.list().some((a) => a.plugins?.includes('codex'))) out.push({ id: 'codex', title: 'Codex CLI is missing', summary: 'Fix: install Codex (brew install --cask codex, or the ChatGPT app), then run codex login.' })
  const model = ctx.settings.get().model
  const provider = providerOf(model || 'anthropic:claude')
  if (!resolveKey(ctx, provider)) out.push({ id: 'model', title: `${provider} API key is missing`, summary: `Fix: add a ${provider} key in Settings. The current model is ${model || provider}.` })
  const macs = ctx.bridge.listMachines().filter((m) => (m.platform ?? 'darwin') === 'darwin')
  if (!macs.length) out.push({ id: 'daemon', title: 'Mac daemon is not connected', summary: 'Fix: open the Boathouse app on this Mac.' })
  else if (!macs.some((m) => m.online)) out.push({ id: 'daemon', title: 'Mac daemon is about to drop', summary: 'The Mac is paired but offline. Fix: open Boathouse on the Mac.' })
  out.push(...tampered(ctx))
  // Resume leaves Stop-all pauses in place on purpose (E29); this only reminds, it never resumes. While halted the owner knows.
  const stopped = ctx.settings.get().halted ? [] : ctx.scheduler.list().filter((r) => r.paused && r.pausedBy === 'halt')
  if (stopped.length) {
    const names = stopped.slice(0, 3).map((r) => r.name).join(', ') + (stopped.length > 3 ? ', ...' : '')
    out.push({ id: 'halt-paused-routines', title: stopped.length === 1 ? '1 routine is still paused by Stop all' : `${stopped.length} routines are still paused by Stop all`, summary: `${names}. Fix: resume them in Settings > Routines.` })
  }
  return out
}

const flagged = new CtxWeakMap<Set<string>>()
/** Pinned things that no longer match what the owner approved. They are already refused silently; this is the warning. */
function tampered(ctx: Ctx): Finding[] {
  const out: Finding[] = []
  for (const m of ctx.plugins.list()) {
    if (ctx.plugins.status(m).state !== 'needs_review') continue // packages: files off their sha256; MCP servers: tool list changed
    out.push({ id: `review:${m.id}`, title: `${m.name} changed since you approved it`, summary: 'It is switched off until you review it. Fix: open Settings > Plugins (or Apps) and review the changes, or remove it.' })
  }
  ctx.skills.list().forEach((s) => ctx.skills.verified(s.name)) // re-pins so a changed folder shows as such
  const seen = flagged.get(ctx) ?? new Set<string>()
  flagged.set(ctx, seen)
  const now = new Set<string>()
  for (const s of ctx.skills.list().filter((x) => x.status === 'changed')) {
    now.add(s.name)
    if (!seen.has(s.name)) ctx.audit.log('skill_integrity_failed', undefined, { name: s.name })
    out.push({ id: `skill:${s.name}`, title: `Skill ${s.name} changed since you approved it`, summary: 'It is not used until you review it. Fix: open Settings > Skills and review the changes, or remove it.' })
  }
  flagged.set(ctx, now)
  return out
}

const ITEM = 'health:daily'

/** Inbox only when something is wrong. A clean check removes the item. */
export function publishHealth(ctx: Ctx, findings: Finding[]): void {
  if (!findings.length) { ctx.inbox.retract(ITEM); return }
  const main = ctx.agents.list().find((a) => a.isMain)
  if (!main) return
  const title = findings.length === 1 ? findings[0]!.title : `${findings.length} things need a look`
  const summary = findings.map((f) => `${f.title}. ${f.summary}`).join(' ')
  ctx.inbox.publish({ id: ITEM, pluginId: 'health', agentId: main.id, kind: 'info', title, summary, actionable: false, href: `chat/${main.id}` })
}
