import { deprioritize } from '@boathouse/protocol/priority'
import { spawn, type ChildProcess } from 'node:child_process'
import { killGroup } from '../codex-cli/cli.js'

/** A JSON-RPC 2.0 peer over an ACP agent's stdio (newline-delimited, `jsonrpc: "2.0"` on every message). ~60 lines instead of the official SDK: see docs/acp-engine.md. */
export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message); this.name = 'RpcError' }
}
export type Notification = { method: string; params: Record<string, any> }
export type AgentRequest = { id: number | string; method: string; params: Record<string, any> }

export interface Agent { pid: number; proc: ChildProcess; exited: Promise<number | null>; kill(): void; write(line: string): void; onLine(f: (l: string) => void): void }
const live = new Set<Agent>()
process.on('exit', () => { for (const a of live) killGroup(a.pid) })

/** Spawn an ACP agent in its own process group (so Stop can kill it and everything it started). The command is configuration, never model- or message-derived. */
/** One JSON-RPC line may be large (a big diff) but not unbounded: an agent that never sends a newline would grow the buffer until the server dies. */
export const MAX_LINE = 16 * 1024 * 1024

export function startAgent(command: string, args: string[], cwd: string, env: Record<string, string>, o: { onStderr?: (d: string) => void; /** The agent sent a line past MAX_LINE: it has been killed. */ onOverflow?: () => void } = {}): Agent {
  const proc = spawn(command, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const pid = proc.pid
  if (!pid) throw new Error(`Could not start ${command}`)
  deprioritize(pid)
  const exited = new Promise<number | null>((r) => { proc.once('exit', (c) => r(c)); proc.once('error', () => r(null)) })
  const listeners: ((l: string) => void)[] = []
  let buf = ''
  proc.stdout!.setEncoding('utf8') // a multibyte character split across two chunks must not turn into replacement characters
  proc.stdout!.on('data', (b: string) => {
    buf += b
    if (buf.length > MAX_LINE && buf.indexOf('\n') < 0) { buf = ''; killGroup(pid); o.onOverflow?.(); return }
    for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) for (const f of listeners) f(line) }
  })
  proc.stderr!.on('data', (b: Buffer) => o.onStderr?.(b.toString()))
  proc.stdin!.on('error', () => undefined)
  proc.on('error', () => undefined) // ENOENT surfaces as `exited` (null) and the caller's message
  const agent: Agent = { pid, proc, exited, kill: () => killGroup(pid), write: (l) => void proc.stdin!.write(l + '\n'), onLine: (f) => void listeners.push(f) }
  live.add(agent)
  void exited.then(() => live.delete(agent))
  return agent
}

export class Rpc {
  private next = 1
  private pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>()
  onNotification: (n: Notification) => void = () => undefined
  /** Answer an agent request: resolve = `result`, reject = a JSON-RPC error. A method nobody handles is an error answer, never silence. */
  onRequest: (r: AgentRequest) => Promise<unknown> = async (r) => { throw new RpcError(-32601, `Tabs does not handle ${r.method}`) }

  constructor(private agent: Pick<Agent, 'write' | 'onLine'>) {
    agent.onLine((line) => {
      let m: any
      try { m = JSON.parse(line) } catch { return } // a stray log line on stdout
      if (m.method && m.id !== undefined) void this.serve(m)
      else if (m.method) { try { this.onNotification({ method: m.method, params: m.params ?? {} }) } catch { /* a bad handler must not kill the reader */ } }
      else if (typeof m.id === 'number') {
        const p = this.pending.get(m.id)
        if (!p) return
        this.pending.delete(m.id)
        clearTimeout(p.timer)
        if (m.error) p.reject(new RpcError(m.error.code ?? -32000, String(m.error.message ?? 'ACP request failed'), m.error.data))
        else p.resolve(m.result)
      }
    })
  }

  private async serve(m: { id: number | string; method: string; params?: Record<string, any> }): Promise<void> {
    try { this.send({ id: m.id, result: (await this.onRequest({ id: m.id, method: m.method, params: m.params ?? {} })) ?? {} }) } catch (e) {
      this.send({ id: m.id, error: { code: e instanceof RpcError ? e.code : -32603, message: e instanceof Error ? e.message : String(e) } })
    }
  }
  private send(o: Record<string, unknown>): void { this.agent.write(JSON.stringify({ jsonrpc: '2.0', ...o })) }

  /** `ms` 0 = no deadline (a prompt turn lasts as long as the agent works; Stop ends it). */
  request<T = any>(method: string, params: unknown, ms = 30_000): Promise<T> {
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new RpcError(-32001, `The agent did not answer ${method} within ${Math.round(ms / 1000)}s`)) }, ms || 2 ** 31 - 1)
      timer.unref()
      this.pending.set(id, { resolve, reject, timer })
      this.send({ id, method, params })
    })
  }
  notify(method: string, params?: unknown): void { this.send({ method, ...(params === undefined ? {} : { params }) }) }
  failAll(e: Error): void { for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(e); this.pending.delete(id) } }
}
