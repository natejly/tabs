import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export interface Proc { pid: number; ppid: number; command: string; /** Process group, and the foreground group of its terminal (a shell's tpgid is the job in front). */ pgid?: number; tpgid?: number }

/** Test seam: the process table and a process's folder. ps works on macOS and Linux; the folder is /proc on Linux and lsof on macOS. */
export const procEnv = {
  table(): Proc[] {
    try {
      return execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,tpgid=,command='], { encoding: 'utf8', timeout: 3000, maxBuffer: 8 << 20 }).split('\n').flatMap((l) => {
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(.*)$/.exec(l)
        return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), tpgid: Number(m[4]), command: m[5]! }] : []
      })
    } catch { return [] }
  },
  cwd(pid: number): string | undefined {
    try {
      if (process.platform === 'linux') return fs.readlinkSync(`/proc/${pid}/cwd`)
      const out = execFileSync('lsof', ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'], { encoding: 'utf8', timeout: 3000 })
      return out.split('\n').find((l) => l.startsWith('n'))?.slice(1)
    } catch { return undefined }
  },
}

/** The `claude` CLI: the binary itself or its node entry. Not Claude Desktop or its helpers. */
export const isClaudeCmd = (command: string): boolean => path.basename(command.trimStart().split(/\s+/)[0] ?? '') === 'claude' || /@anthropic-ai\/claude-code\//.test(command)

const below = (t: Proc[], root: number): Set<number> => {
  const out = new Set<number>([root])
  for (let grew = true; grew;) { grew = false; for (const p of t) if (!out.has(p.pid) && out.has(p.ppid)) { out.add(p.pid); grew = true } }
  return out
}

/** The pid of a `claude` running under this process (a terminal's shell), or undefined. */
export function claudeUnder(root: number | undefined, t: Proc[] = procEnv.table()): number | undefined {
  if (!root) return undefined
  const kids = below(t, root)
  return t.find((p) => p.pid !== root && kids.has(p.pid) && isClaudeCmd(p.command))?.pid
}

/** What a terminal is running in front (the terminal is labelled with it): the command of the shell's foreground job, with its program's path cut to the name. Undefined at a bare prompt. */
export function foregroundCommand(root: number | undefined, t: Proc[] = procEnv.table()): string | undefined {
  const tp = t.find((p) => p.pid === root)?.tpgid
  if (!root || !tp || tp < 0) return undefined
  const kids = below(t, root)
  const fg = t.filter((p) => p.pid !== root && kids.has(p.pid) && p.pgid === tp)
  const lead = fg.find((p) => p.pid === tp) ?? fg[0]
  if (!lead) return undefined
  const [prog = '', ...rest] = lead.command.trim().split(/\s+/)
  return [path.basename(prog), ...rest].join(' ').slice(0, 128)
}

/** `claude` is what the terminal's keys reach: its process group is the terminal's foreground group (not `claude &` with the shell in front, not a shell after claude exited). */
export function claudeForeground(root: number | undefined, t: Proc[] = procEnv.table()): boolean {
  const tp = t.find((p) => p.pid === root)?.tpgid
  if (!root || !tp || tp < 0) return false
  const kids = below(t, root)
  return t.some((p) => p.pid !== root && kids.has(p.pid) && isClaudeCmd(p.command) && p.pgid === tp)
}

export interface ExternalClaude { pid: number; cwd: string; /** From `--resume`/`--session-id` when the command line names it. */ sessionId?: string }
const ID_ARG = /(?:--resume|--session-id|\s-r)[ =]([0-9a-f]{8}-[0-9a-f-]{27})/i

/** Running `claude` processes outside Boathouse: not under this server and not under the given pty roots (tmux panes live outside it). Needs the folder to be readable. */
export function externalClaudes(skipRoots: number[] = [], t: Proc[] = procEnv.table()): ExternalClaude[] {
  const ours = new Set<number>()
  for (const r of [process.pid, ...skipRoots]) for (const p of below(t, r)) ours.add(p)
  const out: ExternalClaude[] = []
  for (const p of t) {
    if (ours.has(p.pid) || !isClaudeCmd(p.command) || /^\S*claude\s+(agents|mcp|doctor|update|install|config)\b/.test(p.command.trimStart())) continue
    if (t.some((q) => q.pid === p.ppid && isClaudeCmd(q.command))) continue // a child of another claude (its own helper)
    const cwd = procEnv.cwd(p.pid)
    if (cwd) out.push({ pid: p.pid, cwd, ...(ID_ARG.exec(p.command) ? { sessionId: ID_ARG.exec(p.command)![1] } : {}) })
  }
  return out
}
