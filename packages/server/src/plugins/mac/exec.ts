import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { LocalExec } from '../../slots.js'
import { Capture, cap, uid } from '../../util.js'

/** Terminal frames that mean the daemon refused or failed. */
function failure(f: ResponseFrame): string | undefined {
  if (f.type === 'refused') return `The computer refused: ${f.reason}`
  if (f.type === 'file_error') return f.message
  return undefined
}

/** `local-exec` over the daemon bridge: zsh on a Mac. */
export function zshExec(ctx: Ctx): LocalExec {
  const one = async (frame: RequestFrame, machineId?: string): Promise<ResponseFrame> => {
    const f = await ctx.bridge.request(frame, { timeoutMs: 60_000, machineId })
    const bad = failure(f)
    if (bad) throw new Error(bad)
    return f
  }
  return {
    shell: { id: 'zsh', label: 'zsh on macOS', pathHint: '/Users/…' },
    async exec(command, o) {
      const out = new Capture()
      const terminal = await ctx.bridge.request(
        { type: 'exec', requestId: uid(), kind: 'shell', command, cwd: o.cwd, timeoutSec: o.timeoutSec, authorizedBy: o.authorizedBy, shell: 'zsh' },
        { signal: o.signal, machineId: o.machineId, timeoutMs: (o.timeoutSec + 30) * 1000, onFrame(f) { if (f.type === 'client') { out.push(f.chunk); o.onChunk?.(f.chunk) } } },
      )
      const bad = failure(terminal)
      if (bad) throw new Error(bad)
      const exitCode = terminal.type === 'control' ? (terminal.exitCode ?? (terminal.signal ? `signal ${terminal.signal}` : 'unknown')) : 'unknown'
      return { output: out.toString(), exitCode }
    },
    async readBytes(path, authorizedBy, o) {
      const f = await one({ type: 'read', requestId: uid(), path, authorizedBy }, o?.machineId)
      if (f.type !== 'file' || f.contentBase64 === undefined) throw new Error('Unexpected response from the computer')
      return Buffer.from(f.contentBase64, 'base64')
    },
    async read(path, authorizedBy, o) {
      return cap((await this.readBytes(path, authorizedBy, o)).toString('utf8'))
    },
    async ls(path, authorizedBy, o) {
      const f = await one({ type: 'ls', requestId: uid(), path, authorizedBy }, o?.machineId)
      if (f.type !== 'file' || !f.entries) throw new Error('Unexpected response from the computer')
      return f.entries
    },
    async write(path, content, authorizedBy, o) {
      const f = await one({ type: 'upload', requestId: uid(), path, contentBase64: Buffer.from(content, 'utf8').toString('base64'), authorizedBy }, o?.machineId)
      return f.type === 'file' ? { undoId: f.undoId, note: f.note } : undefined
    },
    async restore(undoId, authorizedBy, o) {
      const f = await one({ type: 'restore', requestId: uid(), undoId, authorizedBy }, o?.machineId)
      return f.type === 'file' && f.note ? f.note : 'Restored'
    },
  }
}
