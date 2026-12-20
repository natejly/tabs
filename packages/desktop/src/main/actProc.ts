// JSON-lines client for the boathouse-act helper. Only commands.ts / commandsPlugin.ts import this: no renderer or IPC path reaches it.
import { MEDIA_KEYS, WINDOW_POSITIONS, type MediaKey, type WindowPosition } from '@boathouse/protocol'

export type ActOp =
  | { op: 'apps' }
  | { op: 'trusted' }
  | { op: 'open'; bundleId: string }
  | { op: 'window'; position: WindowPosition }
  | { op: 'media'; key: MediaKey }
  | { op: 'fn'; on: boolean }
export interface ActApp { name: string; bundleId: string }
export interface ActReply { ok: boolean; error?: string; trusted?: boolean; apps?: ActApp[] }

export const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/
const TIMEOUT_MS = 3000

/** Anything off the typed union is refused before it can reach stdin. */
export function validOp(o: unknown): o is ActOp {
  if (!o || typeof o !== 'object') return false
  const m = o as Record<string, unknown>
  const keys = Object.keys(m).length
  if (m.op === 'apps' || m.op === 'trusted') return keys === 1
  if (m.op === 'open') return keys === 2 && typeof m.bundleId === 'string' && BUNDLE_ID.test(m.bundleId)
  if (m.op === 'window') return keys === 2 && (WINDOW_POSITIONS as readonly unknown[]).includes(m.position)
  if (m.op === 'media') return keys === 2 && (MEDIA_KEYS as readonly unknown[]).includes(m.key)
  if (m.op === 'fn') return keys === 2 && typeof m.on === 'boolean'
  return false
}

export interface ActChild {
  write(line: string): void
  onLine(cb: (line: string) => void): void
  onExit(cb: () => void): void
  kill(): void
}

export function createActClient(d: { spawn: () => Promise<ActChild>; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void }) {
  const setT = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearT = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let child: ActChild | null = null
  let starting: Promise<ActChild | null> | null = null
  let nextId = 1
  const pending = new Map<number, (r: ActReply) => void>()
  let fn: ((down: boolean) => void) | null = null // the fn key watcher the owner turned on; asked for again (id 0, nobody waits for the reply) whenever the helper restarts
  const failAll = (error: string) => { const all = [...pending.values()]; pending.clear(); for (const f of all) f({ ok: false, error }) }

  function onLine(line: string) {
    let m: Record<string, unknown>
    try { const v = JSON.parse(line) as unknown; if (!v || typeof v !== 'object' || Array.isArray(v)) return; m = v as Record<string, unknown> } catch { return }
    if (m.event === 'fn' && typeof m.down === 'boolean') { fn?.(m.down); return }
    if (typeof m.id !== 'number') return
    const f = pending.get(m.id)
    if (!f) return
    pending.delete(m.id)
    const apps = Array.isArray(m.apps)
      ? m.apps.flatMap((a): ActApp[] => {
        const o = a as { name?: unknown; bundleId?: unknown } | null
        return o && typeof o.name === 'string' && o.name.length > 0 && o.name.length <= 200 && typeof o.bundleId === 'string' && BUNDLE_ID.test(o.bundleId) ? [{ name: o.name, bundleId: o.bundleId }] : []
      })
      : undefined
    f({
      ok: m.ok === true,
      ...(typeof m.error === 'string' ? { error: m.error.slice(0, 80) } : {}),
      ...(typeof m.trusted === 'boolean' ? { trusted: m.trusted } : {}),
      ...(apps ? { apps } : {}),
    })
  }

  async function ensure(): Promise<ActChild | null> {
    if (child) return child
    starting ??= d.spawn().then((c) => {
      child = c
      c.onLine(onLine)
      c.onExit(() => { if (child === c) child = null; failAll('exit') })
      if (fn) { try { c.write(`${JSON.stringify({ id: 0, op: 'fn', on: true })}\n`) } catch { /* the exit handler resets */ } }
      return c
    }).catch(() => null).finally(() => { starting = null })
    return starting
  }

  const client = {
    async request(op: ActOp): Promise<ActReply> {
      if (!validOp(op)) return { ok: false, error: 'refused' }
      const c = await ensure()
      if (!c) return { ok: false, error: 'spawn' }
      const id = nextId++
      return new Promise<ActReply>((resolve) => {
        const t = setT(() => { if (pending.delete(id)) resolve({ ok: false, error: 'timeout' }) }, TIMEOUT_MS)
        pending.set(id, (r) => { clearT(t); resolve(r) })
        try { c.write(`${JSON.stringify({ id, ...op })}\n`) } catch { if (pending.delete(id)) { clearT(t); resolve({ ok: false, error: 'exit' }) } }
      })
    },
    /** Watch the fn key (`cb(true)` on press, `cb(false)` on release), or stop with null. The helper refuses without Accessibility: the answer is only `trusted` in status. */
    async setFn(cb: ((down: boolean) => void) | null): Promise<void> {
      const was = fn
      fn = cb
      if (cb) { await client.request({ op: 'fn', on: true }); return }
      if (was && child) await client.request({ op: 'fn', on: false })
    },
    close() { const c = child; child = null; failAll('closed'); if (c) c.kill() },
  }
  return client
}
export type ActClient = ReturnType<typeof createActClient>
