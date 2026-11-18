import { randomBytes } from 'node:crypto'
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
export function hookCalls(cwd: string, p: unknown): { id: string; calls: GateCall[] } {
  const a = obj(p)
  const id = str(a.tool_use_id)
  const abs = (x: string): string => path.resolve(cwd, x)
  const shell = (command: string, wd: string): GateCall => ({ toolName: 'Bash', input: { command: wd && abs(wd) !== path.resolve(cwd) ? `cd ${abs(wd)} && ${command}` : command } })
  if (a.hook_event_name === 'beforeShellExecution') return { id, calls: [shell(str(a.command), str(a.cwd))] }
  const name = str(a.tool_name).toLowerCase()
  const input = obj(a.tool_input)
  if (/shell|bash|terminal/.test(name)) return { id, calls: [shell(str(input.command), str(input.workingDirectory) || str(input.cwd))] }
  if (/todo/.test(name)) return { id, calls: [] }
  if (/^(read|grep|glob|ls|list|search|semsearch|readlints|lint)/.test(name) && !/write|edit|delete/.test(name)) {
    const x = pathOf(input)
    return { id, calls: x ? [{ toolName: /grep/.test(name) ? 'Grep' : /glob/.test(name) ? 'Glob' : /^ls|list/.test(name) ? 'LS' : 'Read', input: { file_path: abs(x), path: abs(x) } }] : [] }
  }
  const x = pathOf(input)
  if (/delete|remove/.test(name)) return { id, calls: [{ toolName: 'Bash', input: { command: `rm ${x ? abs(x) : '/'}` } }] }
  return { id, calls: [{ toolName: /write|create/.test(name) ? 'Write' : 'Edit', input: { file_path: x ? abs(x) : '/', ...(/write|create/.test(name) ? { content: str(input.fileText) || str(input.contents) } : { old_string: '', new_string: '' }) } }] }
}

const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export interface HookServer { sock: string; token: string; close(): void }
export type HookDecide = (payload: unknown, signal: AbortSignal) => Promise<{ allow: true } | { allow: false; message: string }>

/**
 * A private unix socket (0700 directory, random token) the hook command asks. Every request is decided by `decide` (the gate); a bad token, a malformed line or a throw is a deny.
 * The socket is not in the agent's environment: its path lives only in the per-session hooks.json.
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
    let buf = ''
    let done = false
    const reply = (r: { permission: 'allow' | 'deny'; user_message?: string }): void => { if (done) return; done = true; c.end(JSON.stringify(r) + '\n') }
    c.on('close', () => { conns.delete(c); ctl.abort() }) // the hook died (a timeout, Stop): the ask is withdrawn
    c.on('error', () => undefined)
    c.on('data', (d) => {
      buf += d
      if (buf.length > 4_000_000) return reply({ permission: 'deny', user_message: 'Request too large' })
      const i = buf.indexOf('\n')
      if (i < 0 || done) return
      let m: { token?: unknown; payload?: unknown }
      try { m = JSON.parse(buf.slice(0, i)) } catch { return reply({ permission: 'deny', user_message: 'Unreadable request' }) }
      if (m.token !== token) return reply({ permission: 'deny', user_message: 'Unknown caller' })
      decide(m.payload, ctl.signal).then((r) => reply(r.allow ? { permission: 'allow' } : { permission: 'deny', user_message: r.message }), () => reply({ permission: 'deny', user_message: 'Boathouse could not decide' }))
    })
  })
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(sock, res) })
  return { sock, token, close: () => { for (const c of conns) c.destroy(); server.close(); fs.rmSync(dir, { recursive: true, force: true }) } }
}

/**
 * The session's own HOME for the worker: Cursor's "user" settings layer (`~/.cursor/hooks.json`) is read from here, so the owner's real ~/.cursor hooks, MCP servers and rules are never loaded and ours always are.
 * `~/.cursor/sdk` links to the real one so the SDK finds its own sign-in (the link is only made, never read). One folder per session, so a resume finds its agent store.
 */
export function prepareHome(o: { dir: string; realHome: string; node: string; hook: string; sock: string; token: string }): string {
  const home = path.join(o.dir, 'home')
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true, mode: 0o700 })
  const link = path.join(home, '.cursor', 'sdk')
  const target = path.join(o.realHome, '.cursor', 'sdk')
  try { fs.lstatSync(link) } catch { try { fs.symlinkSync(target, link) } catch { /* no sign-in to link: the SDK will say signed out */ } }
  const command = `${q(o.node)} ${q(o.hook)} ${q(o.sock)} ${o.token}`
  const hook = { command, timeout: 3600, failClosed: true }
  fs.writeFileSync(path.join(home, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { preToolUse: [hook], beforeShellExecution: [hook] } }), { mode: 0o600 })
  return home
}
