import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { kvGet } from '../../db.js'
import { pidAlive } from '../../jobs.js'
import { claudeConfigDirs, claudeConfigRoot } from '../claude-code/profiles.js'
import { sessions } from '../claude-code/store.js'
import { liveRec, livePid, isReconnecting } from '../claude-code/runner.js'
import { agentStates } from '../claude-code/watch.js'
import type { JEntry, Journal } from './journal.js'

export const FRESH_MS = 2 * 60_000

/** Everything outside the process that liveness needs, injectable for tests. */
export const env = {
  /** This process's start: a routine run begun after it is ours and still running; one before it died with the last process. */
  bootAt: Date.now(),
  now: (): number => Date.now(),
  alive: (pid: number): boolean => pidAlive(pid),
  /** Session ids `claude agents --json` lists; undefined = could not ask (unknown, never "dead"). */
  agents: (ctx: Ctx): Promise<Set<string> | undefined> => agentStates(ctx, claudeConfigDirs(ctx)).then((m) => m && new Set(m.keys())),
  /** mtime of `~/.claude/projects/*\/<sessionId>.jsonl` (any project folder: the slug rule is Claude's, not ours). */
  transcriptMtime(sessionId: string, configRoot?: string): number | undefined { // configRoot: the session's own account folder
    const root = path.join(configRoot ?? (process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')), 'projects')
    try {
      for (const d of fs.readdirSync(root)) {
        try { return fs.statSync(path.join(root, d, `${sessionId}.jsonl`)).mtimeMs } catch { /* not in this folder */ }
      }
    } catch { /* no projects dir */ }
    return undefined
  },
}

/** Is this Claude Code session working right now? Any one signal is enough. */
export async function ccAlive(ctx: Ctx, e: JEntry, agents?: Set<string> | undefined): Promise<boolean> {
  const rec = String(e.data.recId ?? '')
  if (rec && (liveRec(ctx, rec) || isReconnecting(rec))) return true // this very process runs it, or runs on another computer's daemon and is about to be taken over (never a second `claude` on the transcript)
  const sid = e.data.sdkSessionId ? String(e.data.sdkSessionId) : ''
  const known = agents ?? (await env.agents(ctx))
  if (sid && known?.has(sid)) return true
  const pid = Number(e.data.pid) || (rec ? livePid(ctx, rec) : undefined)
  if (pid && env.alive(pid)) return true
  const r = rec ? sessions(ctx).get(rec) : undefined
  const m = sid ? env.transcriptMtime(sid, r ? claudeConfigRoot(ctx, r, os.homedir()) : undefined) : undefined
  return m !== undefined && env.now() - m < FRESH_MS
}

const unanswered = (ctx: Ctx, agentId: string): boolean => {
  const f = kvGet(ctx.db, `inflight:${agentId}`)
  return !!f && f !== 'null'
}

/**
 * Settle every `running` entry: still alive -> running, done -> finished, otherwise interrupted.
 * Runs at boot (before the journal is ever rewritten) and again after a sleep gap or a manual refresh.
 */
export async function reconcile(ctx: Ctx, j: Journal): Promise<void> {
  const now = env.now()
  const running = [...j.entries.values()].filter((e) => e.status === 'running')
  const agents = running.some((e) => e.kind === 'claude-code') ? await env.agents(ctx) : undefined
  for (const e of running) {
    let verdict: 'running' | 'finished' | 'interrupted' = 'interrupted'
    if (e.kind === 'claude-code') {
      const rec = sessions(ctx).get(String(e.data.recId))
      verdict = (await ccAlive(ctx, e, agents)) ? 'running' : rec && !rec.limitWait ? 'interrupted' : 'finished' // one waiting for its usage limit goes on by itself
    } else if (e.kind === 'turn') {
      const id = e.agentId ?? ''
      verdict = ctx.loop.hasActiveRun(id) ? 'running' : unanswered(ctx, id) ? 'interrupted' : 'finished'
    } else if (e.kind === 'task') {
      const t = ctx.tasks.get(String(e.data.taskId))
      verdict = !t ? 'finished' : t.status === 'running' ? 'running' : t.status === 'failed' && /server restarted|process was gone/.test(t.result ?? '') ? 'interrupted' : 'finished'
    } else {
      const r = ctx.scheduler.get(String(e.data.routineId))
      const open = !!r && r.lastRunAt === e.data.runAt && (!r.lastResult || r.lastResult.at < (r.lastRunAt ?? 0))
      // ponytail: the in-flight set is private to Triggers, so "ours" = started since this process booted
      verdict = !open ? 'finished' : Number(e.data.runAt) >= env.bootAt ? 'running' : 'interrupted'
    }
    j.setStatus(e.id, verdict, now)
  }
}
