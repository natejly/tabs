import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'
import { config, type Rec } from './store.js'
import { env as runnerEnv } from './runner.js'

/** `claude agents --json` states by session id and agent id; undefined = could not ask (unknown, never "dead"). */
export const agentStates = (ctx: Ctx, dirs: (string | undefined)[] = [undefined]): Promise<Map<string, string> | undefined> => {
  if (offline() || process.env.NODE_TEST_CONTEXT !== undefined) return Promise.resolve(undefined) // a sealed or test server never asks the real CLI
  let bin = 'claude'
  try { bin = runnerEnv.resolveCli(config(ctx).cliPath) ?? 'claude' } catch { /* fall back to PATH */ }
  return askAgents(bin, dirs)
}
export const askAgents = (bin: string, dirs: (string | undefined)[]): Promise<Map<string, string> | undefined> => new Promise((resolve) => {
  // One ask per config folder (the default and each engine account in use): an account's sessions are invisible to `claude agents` under another folder. Any failure = unknown.
  const ask = (dir: string | undefined): Promise<Map<string, string> | undefined> => new Promise((res) => {
    execFile(bin, ['agents', '--json'], { timeout: 5000, maxBuffer: 4 << 20, env: dir ? { ...process.env, CLAUDE_CONFIG_DIR: dir } : process.env }, (err, out) => {
      if (err) return res(undefined)
      try {
        const m = new Map<string, string>()
        for (const a of JSON.parse(out) as { sessionId?: string; id?: string; state?: string }[]) for (const k of [a.sessionId, a.id]) if (typeof k === 'string') m.set(k, a.state ?? '')
        res(m)
      } catch { res(undefined) }
    })
  })
  void Promise.all([...new Set(dirs)].map(ask)).then((all) => resolve(all.some((m) => !m) ? undefined : new Map(all.flatMap((m) => [...m!]))))
})

export interface Tail { at: number; endTurn: boolean; text?: string }
/** The end of `~/.claude/projects/*\/<sessionId>.jsonl` (any project folder: the slug rule is Claude's): did the last message end a turn? */
export function transcriptTail(sessionId: string, configRoot?: string): Tail | undefined {
  const root = path.join(configRoot ?? (process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')), 'projects')
  let file: string | undefined
  try { for (const d of fs.readdirSync(root)) if (fs.existsSync(path.join(root, d, `${sessionId}.jsonl`))) { file = path.join(root, d, `${sessionId}.jsonl`); break } } catch { return undefined }
  if (!file) return undefined
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const st = fs.fstatSync(fd)
      const n = Math.min(st.size, 65_536)
      const b = Buffer.alloc(n)
      fs.readSync(fd, b, 0, n, st.size - n)
      const lines = b.toString().split('\n')
      if (st.size > n) lines.shift() // cut mid-line
      for (let i = lines.length - 1; i >= 0; i--) {
        let e: { type?: string; message?: { stop_reason?: string; content?: unknown } }
        try { e = JSON.parse(lines[i]!) } catch { continue }
        if (e.type !== 'assistant' && e.type !== 'user') continue
        if (e.type === 'user') return { at: st.mtimeMs, endTurn: false }
        const c = e.message?.content
        const text = Array.isArray(c) ? c.map((x) => (x && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('').trim() : typeof c === 'string' ? c.trim() : ''
        return { at: st.mtimeMs, endTurn: e.message?.stop_reason === 'end_turn', ...(text ? { text } : {}) }
      }
      return { at: st.mtimeMs, endTurn: false }
    } finally { fs.closeSync(fd) }
  } catch { return undefined }
}

/** Test seam. */
export const env = { agents: agentStates, transcript: transcriptTail }

export interface Sig { state: Rec['state']; asking: boolean; turnAt: number; activeAt: number; toolSince?: number; agent?: string; transcript?: Tail }
export type Verdict = { kind: 'running' } | { kind: 'done'; text?: string } | { kind: 'waiting'; reason: string } | { kind: 'stalled'; reason: string } | { kind: 'failed'; reason: string }
const QUIET_MS = 15_000

/** Pure: what the signals say about a session the runner thinks is mid-turn. Never decides anything about an open approval. */
export function judge(g: Sig, now: number, lim: { idleMs: number; capMs?: number }): Verdict {
  if (g.state !== 'running' && g.state !== 'waiting') return { kind: 'running' } // idle sessions are idleCloseMin's job
  if (g.asking || g.state === 'waiting') return { kind: 'running' } // the owner holds it: exempt from idle and cap
  const since = now - Math.max(g.activeAt, g.transcript?.at ?? 0)
  const quiet = g.toolSince === undefined && since >= QUIET_MS
  if (quiet && (g.agent === 'done' || g.agent === 'stopped' || g.transcript?.endTurn)) return { kind: 'done', ...(g.transcript?.text ? { text: g.transcript.text } : {}) }
  if (g.agent === 'blocked' && !g.transcript?.endTurn) return { kind: 'waiting', reason: 'Claude Code is asking something in its terminal' } // blocked + finished turn = just sitting at the prompt
  if (lim.capMs && now - g.turnAt >= lim.capMs) return { kind: 'failed', reason: `Hit the ${Math.round(lim.capMs / 60_000)} min turn cap` }
  if (g.toolSince === undefined && since >= lim.idleMs) return { kind: 'stalled', reason: `No activity for ${Math.round(lim.idleMs / 60_000)} min` }
  return { kind: 'running' }
}
