import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { kvGet } from '../../db.js'
import { pidAlive } from '../../jobs.js'
import { config, sessions } from '../claude-code/store.js'
import { liveRec, livePid, env as runnerEnv } from '../claude-code/runner.js'
import type { JEntry, Journal } from './journal.js'

export const FRESH_MS = 2 * 60_000

/** Everything outside the process that liveness needs, injectable for tests. */
export const env = {
  /** This process's start: a routine run begun after it is ours and still running; one before it died with the last process. */
  bootAt: Date.now(),
  now: (): number => Date.now(),
  alive: (pid: number): boolean => pidAlive(pid),
  /** Session ids `claude agents --json` lists; undefined = could not ask (unknown, never "dead"). */
  agents: (ctx: Ctx): Promise<Set<string> | undefined> => new Promise((resolve) => {
    let bin = 'claude'
    try { bin = runnerEnv.resolveCli(config(ctx).cliPath) ?? 'claude' } catch { /* fall back to PATH */ }
    execFile(bin, ['agents', '--json'], { timeout: 5000, maxBuffer: 4 << 20 }, (err, out) => {
      if (err) return resolve(undefined)
      try {
        const list = JSON.parse(out) as { sessionId?: string; id?: string }[]
        resolve(new Set(list.flatMap((a) => [a.sessionId, a.id].filter((x): x is string => typeof x === 'string'))))
      } catch { resolve(undefined) }
    })
  }),
  /** mtime of `~/.claude/projects/*\/<sessionId>.jsonl` (any project folder: the slug rule is Claude's, not ours). */
  transcriptMtime(sessionId: string): number | undefined {
    const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects')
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
  if (rec && liveRec(ctx, rec)) return true // this very process runs it
  const sid = e.data.sdkSessionId ? String(e.data.sdkSessionId) : ''
  const known = agents ?? (await env.agents(ctx))
  if (sid && known?.has(sid)) return true
  const pid = Number(e.data.pid) || (rec ? livePid(ctx, rec) : undefined)
  if (pid && env.alive(pid)) return true
  const m = sid ? env.transcriptMtime(sid) : undefined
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
      verdict = (await ccAlive(ctx, e, agents)) ? 'running' : sessions(ctx).get(String(e.data.recId)) ? 'interrupted' : 'finished'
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
