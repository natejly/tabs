import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

/** What the gate (canUseTool) is asked for one Cursor tool call. Same shape as the other engines: a Claude tool name the policy, cards and floors already know. */
export interface GateCall { toolName: string; input: Record<string, unknown> }
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})

/** The first string among the keys Cursor's tools are known to use for a path. */
const pathOf = (a: Record<string, any>): string => str(a.path) || str(a.file_path) || str(a.filePath) || str(a.target_file) || str(a.targetFile) || str(a.relative_workspace_path) || str(a.targetDirectory)

/**
 * A hook request (preToolUse or beforeShellExecution) as the gate calls it. Deny by default: a tool this does not know is a write, and a write with no path asks about `/`, so it never reads as
 * "inside the folder". Only reads and the todo list skip the card, and a read outside the folder still goes to the gate (which asks).
 */
export function hookCalls(cwd: string, p: unknown): { id: string; calls: GateCall[]; deny?: string } {
  const a = obj(p)
  const id = str(a.tool_use_id)
  const abs = (x: string): string => path.resolve(cwd, x)
  const shell = (command: string, wd: string): GateCall => ({ toolName: 'Bash', input: { command: wd && abs(wd) !== path.resolve(cwd) ? `cd ${abs(wd)} && ${command}` : command } })
  const noShell = (): { id: string; calls: GateCall[]; deny: string } => ({ id, calls: [], deny: 'Tabs could not read which command this was, so it was blocked.' })
  if (a.hook_event_name === 'beforeShellExecution') return str(a.command).trim() ? { id, calls: [shell(str(a.command), str(a.cwd))] } : noShell()
  const name = str(a.tool_name).toLowerCase()
  if (!name) return { id, calls: [], deny: 'Tabs could not read which tool this was, so it was blocked.' }
  const input = obj(a.tool_input)
  if (/shell|bash|terminal/.test(name)) return str(input.command).trim() ? { id, calls: [shell(str(input.command), str(input.workingDirectory) || str(input.cwd))] } : noShell()
  if (/todo/.test(name)) return { id, calls: [] }
  if (/^(task|subagent)/.test(name)) return { id, calls: [{ toolName: 'Agent', input: { description: str(input.description), prompt: str(input.prompt).slice(0, 4000) } }] } // a read-only helper: the policy keeps it inside the session; what it runs is gated by its own hook calls and the canary
  if (/^(read|grep|glob|ls|list|search|semsearch|readlints|lint)/.test(name) && !/write|edit|delete/.test(name)) {
    const x = pathOf(input)
    return { id, calls: x ? [{ toolName: /grep/.test(name) ? 'Grep' : /glob/.test(name) ? 'Glob' : /^ls|list/.test(name) ? 'LS' : 'Read', input: { file_path: abs(x), path: abs(x) } }] : [] }
  }
  const x = pathOf(input)
  if (/delete|remove/.test(name)) return { id, calls: [{ toolName: 'Bash', input: { command: `rm ${x ? abs(x) : '/'}` } }] }
  return { id, calls: [{ toolName: /write|create/.test(name) ? 'Write' : 'Edit', input: { file_path: x ? abs(x) : '/', ...(/write|create/.test(name) ? { content: str(input.fileText) || str(input.contents) } : { old_string: '', new_string: '' }) } }] }
}

const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export interface HookServer { sock: string; token: string; /** The socket's inode, which the hook checks so it never talks to a look-alike at the same path. */ ino: number; close(): void }
export type HookDecide = (payload: unknown, signal: AbortSignal) => Promise<{ allow: true } | { allow: false; message: string }>

const mac = (token: string, ...parts: string[]): string => createHmac('sha256', token).update(parts.join('\n')).digest('hex')
const same = (a: unknown, b: string): boolean => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * A private unix socket (0700 directory, random token) the hook command asks. The token never crosses the wire: both sides prove they hold it with HMACs over fresh nonces
 * (client nonce, then server nonce with a proof, then the request with a proof, then the answer with a proof), so a look-alike server cannot make a hook allow anything.
 * Every request is decided by `decide` (the gate); a bad proof, a malformed line or a throw is a deny.
 */
export async function startHookServer(decide: HookDecide): Promise<HookServer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-cur-')) // short path: unix socket paths are limited to ~100 bytes
  fs.chmodSync(dir, 0o700)
  const sock = path.join(dir, 'h.sock')
  const token = randomBytes(24).toString('hex')
  const conns = new Set<net.Socket>()
  const server = net.createServer((c) => {
    conns.add(c)
    const ctl = new AbortController()
    const sn = randomBytes(16).toString('hex')
    let cn = ''
    let buf = ''
    let step = 0
    let done = false
    const send = (o: Record<string, unknown>): void => void c.write(JSON.stringify(o) + '\n')
    const reply = (permission: 'allow' | 'deny', user_message?: string): void => { if (done) return; done = true; c.end(JSON.stringify({ permission, ...(user_message ? { user_message } : {}), proof: mac(token, 'r', cn, sn, permission) }) + '\n') }
    c.on('close', () => { conns.delete(c); ctl.abort() }) // the hook died (a timeout, Stop): the ask is withdrawn
    c.on('error', () => undefined)
    c.on('data', (d) => {
      buf += d
      if (buf.length > 4_000_000) { done = true; return void c.destroy() }
      for (let i; (i = buf.indexOf('\n')) >= 0 && !done;) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let m: { cn?: unknown; proof?: unknown; payload?: unknown }
        try { m = JSON.parse(line) } catch { done = true; return void c.destroy() }
        if (step === 0) { if (typeof m.cn !== 'string' || m.cn.length > 100) { done = true; return void c.destroy() } cn = m.cn; step = 1; send({ sn, proof: mac(token, 's', cn, sn) }) }
        else if (step === 1) {
          step = 2
          if (!same(m.proof, mac(token, 'c', cn, sn, JSON.stringify(m.payload ?? null)))) { done = true; return void c.destroy() } // not our hook: no answer at all
          decide(m.payload, ctl.signal).then((r) => reply(r.allow ? 'allow' : 'deny', r.allow ? undefined : r.message), () => reply('deny', 'Tabs could not decide'))
        }
      }
    })
  })
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(sock, res) })
  fs.chmodSync(sock, 0o600)
  return { sock, token, ino: fs.statSync(sock).ino, close: () => { for (const c of conns) c.destroy(); server.close(); fs.rmSync(dir, { recursive: true, force: true }) } }
}

/** Startup files a shell reads from HOME before it runs a command (the SDK runs each hook as `$SHELL -lc`). They are created empty and read-only, and watched. */
export const STARTUP_FILES = ['.zshenv', '.zprofile', '.zshrc', '.zlogin', '.profile', '.bash_profile', '.bash_login', '.bashrc', '.bash_logout']
/** `$SHELL` for the worker where there is no zsh. The SDK tells shells apart by name, so it must be called bash. */
export const PLAIN_BASH = path.join('.tabs', 'bash')
const plainBash = (bin: string): string => `#!/bin/sh
# Written by Tabs: bash that reads no startup file, whatever flags it is given.
if [ "$1" = -lc ]; then shift; set -- -c "$@"; fi
exec ${bin} --noprofile --norc "$@"
`
/** Config the SDK would load from HOME that could add, replace or empty our hooks. */
const WATCHED = [...STARTUP_FILES, PLAIN_BASH, '.cursor/hooks.json', '.cursor/mcp.json', '.claude/settings.json', '.claude/settings.local.json']

/** What the watched files hold right now (a hash, or absent): compared with the baseline before every send and on every tool event. */
export function homeFingerprint(home: string): string {
  return createHash('sha256').update(WATCHED.map((f) => { try { return `${f}:${createHash('sha256').update(fs.readFileSync(path.join(home, f))).digest('hex')}` } catch { return `${f}:-` } }).join('\n')).digest('hex')
}

/**
 * The session's own HOME for the worker: Cursor's "user" settings layer (`~/.cursor/hooks.json`) is read from here, so the owner's real ~/.cursor hooks, MCP servers and rules are never loaded and ours always are.
 * `~/.cursor/sdk` links to the real one so the SDK finds its own sign-in (the link is only made, never read). One folder per session, so a resume finds its agent store.
 * Returns the home and its fingerprint; the caller kills the worker if the fingerprint ever changes.
 */
export function prepareHome(o: { dir: string; realHome: string; node: string; hook: string; sock: string; token: string; ino: number }): { home: string; fingerprint: string } {
  const home = path.join(o.dir, 'home')
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true, mode: 0o700 })
  const link = path.join(home, '.cursor', 'sdk')
  const target = path.join(o.realHome, '.cursor', 'sdk')
  try { fs.lstatSync(link) } catch { try { fs.symlinkSync(target, link) } catch { /* no sign-in to link: the SDK will say signed out */ } }
  for (const f of STARTUP_FILES) { const p = path.join(home, f); try { fs.chmodSync(p, 0o600) } catch { /* new */ } fs.writeFileSync(p, ''); fs.chmodSync(p, 0o444) }
  const sh = path.join(home, PLAIN_BASH)
  fs.mkdirSync(path.dirname(sh), { recursive: true, mode: 0o700 })
  fs.rmSync(sh, { force: true })
  fs.writeFileSync(sh, plainBash(['/bin/bash', '/usr/bin/bash'].find((b) => fs.existsSync(b)) ?? 'bash'), { mode: 0o555 })
  for (const f of ['.claude/settings.json', '.claude/settings.local.json', '.cursor/mcp.json']) fs.rmSync(path.join(home, f), { force: true })
  const command = `${q(o.node)} ${q(o.hook)} ${q(o.sock)} ${o.token} ${o.ino}`
  const hook = { command, timeout: 3600, failClosed: true }
  const hj = path.join(home, '.cursor', 'hooks.json')
  try { fs.chmodSync(hj, 0o600) } catch { /* new */ }
  fs.writeFileSync(hj, JSON.stringify({ version: 1, hooks: { preToolUse: [hook], beforeShellExecution: [hook] } }), { mode: 0o600 })
  fs.chmodSync(hj, 0o444)
  return { home, fingerprint: homeFingerprint(home) }
}
