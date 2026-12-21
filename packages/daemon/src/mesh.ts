import type { DaemonServer, RequestFrame, UcHelloRequest } from '@boathouse/protocol'
import { hostLoad } from './load.js'
import { livePids } from './spawn.js'
import type { AuditFn } from './audit.js'
import { describeError } from './errors.js'
import { createExecutor, type DaemonSettings } from './executor.js'
import { applyRemote, type Remote } from './permission.js'
import { urlKey } from './servers.js'
import { createTransport, type TransportOpts } from './transport.js'

/** A server to serve. `credential` is used as given; `mint` fetches (and, on a 401, re-fetches) one from a token this process holds. With neither, `needCredential` is asked. */
/** `key`: what the mint is made from (a token fingerprint); a different key for the same address reconnects (a re-join swapped the device token). */
export interface ServerSpec { url: string; credential?: string; mint?: () => Promise<string>; key?: string }

export interface MeshOpts {
  machineId: string
  hello: () => UcHelloRequest
  getSettings: () => DaemonSettings
  audit?: AuditFn
  log: (m: string) => void
  debug?: (m: string) => void
  /** A server rejected a credential this process cannot mint: ask whoever handed it over for a new one (answer arrives through `sync`). Unset: `onFatal`. */
  needCredential?: (url: string) => void
  onFatal?: (url: string) => never
  /** Extra transport options (tests: fast backoff). */
  transport?: Partial<TransportOpts>
  executor?: Partial<Parameters<typeof createExecutor>[0]>
  /** Spawns are killed after this long with no successful exchange with their server (it forgot them or is gone). Default 10 min. */
  leaseMs?: number
  /** The same for spawns the owner started (a coding session they opened): the owner's computer may be closed for hours and the session should be there when it opens again. Default: never. Only an explicit Stop (or the session ending) kills a coding session's process; losing the server, or a link, does not (env BOATHOUSE_OWNER_SPAWN_LEASE_MS sets a limit). */
  ownerLeaseMs?: number
  /** How often the lease is checked (tests). */
  leaseCheckMs?: number
  /** Each server's connection state as it changes (null: the server was removed). Feeds daemon-status.json. */
  onStatus?: (url: string, s: { state: 'connecting' | 'connected' | 'error'; error?: string } | null) => void
}

interface Conn { spec: ServerSpec; ac: AbortController; executor?: ReturnType<typeof createExecutor>; nudge?: () => void; lastContact: number; waiting?: (c: string) => void; done: Promise<void> }

const jitter = (ms: number) => Math.round(ms * (0.8 + 0.4 * Math.random()))
const sleep = (ms: number, s: AbortSignal) => new Promise<void>((r) => {
  const done = () => { clearTimeout(t); s.removeEventListener('abort', done); r() } // a listener left per retry piles up on the long-lived signal
  const t = setTimeout(done, ms)
  s.addEventListener('abort', done, { once: true })
})
const REMINT_GAP_MS = 1000 // a credential that is rejected again right after a mint is not fixed by minting again
const NEED_TIMEOUT_MS = 60_000

/**
 * One daemon, N servers. Each connection has its own transport, executor (so request ids and frames never cross servers),
 * per-server level from that server, and its own backoff: one dead or hostile server cannot slow another.
 */
export function createMesh(o: MeshOpts) {
  const conns = new Map<string, Conn>()
  const leaseMs = o.leaseMs ?? 10 * 60_000
  const ownerLeaseMs = Math.max(leaseMs, o.ownerLeaseMs ?? (Number(process.env.BOATHOUSE_OWNER_SPAWN_LEASE_MS) || Infinity))
  const LINK_MS = 45_000 // the watch stream's heartbeat is 10 s and the safety poll 15 s: this long with no exchange means no server
  const lease = setInterval(() => {
    for (const c of conns.values()) {
      const idle = Date.now() - c.lastContact
      c.executor?.setLink(idle < Math.min(LINK_MS, leaseMs))
      for (const [ms, owner] of [[leaseMs, false], [ownerLeaseMs, true]] as const) {
        if (idle > ms && c.executor?.spawnOwners().some((x) => x === owner)) {
          o.log(`[${c.spec.url}] no contact for ${Math.round(ms / 1000)} s; killing its ${owner ? "owner's " : ''}spawned processes`)
          c.executor!.cancelSpawns((x) => x === owner)
        }
      }
    }
  }, o.leaseCheckMs ?? Math.min(30_000, Math.max(50, leaseMs / 4), 5000))
  lease.unref()

  async function serve(c: Conn): Promise<void> {
    const { spec } = c, sig = c.ac.signal
    const tag = (m: string) => o.log(`[${spec.url}] ${m}`)
    const status = (st: 'connecting' | 'connected' | 'error', error?: string) => { if (!sig.aborted) o.onStatus?.(spec.url, { state: st, ...(error ? { error } : {}) }) }
    status('connecting')
    let credential = spec.credential
    let lastMint = 0
    const mint = async (): Promise<string> => {
      lastMint = Date.now()
      return spec.mint!()
    }
    for (let backoff = 1000; !credential && !sig.aborted; backoff = Math.min(backoff * 2, 30_000)) {
      try { credential = await mint() } catch (e) { const why = describeError(e); status('error', why); tag(`credential: ${why}; retry in ~${backoff} ms`); await sleep(jitter(backoff), sig) }
    }
    if (!credential || sig.aborted) return
    let remote: Remote | undefined // what THIS server's owner chose for this computer; the local ceiling still caps it
    const onConfig = (r: Remote) => {
      const next = { permission: r.permission, name: r.name ?? remote?.name }
      if (next.permission !== (remote?.permission ?? null)) o.audit?.({ ev: 'remote-permission', server: spec.url, permission: next.permission, ceiling: o.getSettings().localToolPermissionCeiling ?? null })
      remote = next
    }
    const onUnauthorized = async (): Promise<string> => {
      if (spec.mint) {
        if (Date.now() - lastMint < REMINT_GAP_MS) throw new Error('credential rejected again right after a mint')
        tag('server rejected credential (401); re-minting')
        return mint()
      }
      if (!o.needCredential) { tag('server rejected credential (401); exiting'); return o.onFatal!(spec.url) }
      tag('server rejected credential (401); asking for a new one')
      return new Promise<string>((res, rej) => {
        const t = setTimeout(() => { c.waiting = undefined; rej(new Error('no new credential came back')) }, NEED_TIMEOUT_MS)
        c.waiting = (n) => { clearTimeout(t); c.waiting = undefined; res(n) }
        o.needCredential!(spec.url)
      })
    }
    const t = createTransport({
      serverUrl: spec.url, credential, machineId: o.machineId, signal: sig, onConfig, onUnauthorized,
      hello: () => ({ ...o.hello(), liveSpawns: c.executor?.liveSpawns() ?? [] }), // per server: its own spawns, so it can reconcile
      load: () => hostLoad(livePids),
      onContact: () => { c.lastContact = Date.now(); c.executor?.setLink(true) },
      onStatus: (st) => (st.connected ? status('connected') : status('error', st.error)),
      log: tag, debug: (m) => o.debug?.(`[${spec.url}] ${m}`), ...o.transport,
    })
    c.executor = createExecutor({ getSettings: () => applyRemote(o.getSettings(), remote), send: t.send, ...(o.audit ? { audit: o.audit } : {}), ...o.executor, serverKey: urlKey(spec.url) })
    c.nudge = t.nudge
    await c.executor.adopted // spawns a previous daemon left running are ours again before the first hello
    await t.run((f: RequestFrame) => c.executor!.handle(f))
  }

  function stop(c: Conn, detach = false) { if (detach) c.executor?.detachAll(); else c.executor?.cancelAll(); c.ac.abort() }
  function start(spec: ServerSpec): Conn {
    const c: Conn = { spec, ac: new AbortController(), done: Promise.resolve(), lastContact: Date.now() }
    c.done = serve(c).catch((e) => o.log(`[${spec.url}] stopped: ${(e as Error).message}`))
    return c
  }

  return {
    /** Make the live connections match `specs`: new ones start, missing ones stop (their running commands are cancelled), a changed credential reconnects (or answers a pending 401 request). */
    sync(specs: readonly ServerSpec[]): void {
      const want = new Map(specs.map((s) => [urlKey(s.url), s]))
      for (const [k, c] of conns) {
        const w = want.get(k)
        if (!w) { o.log(`left ${c.spec.url}`); stop(c); conns.delete(k); o.onStatus?.(c.spec.url, null) }
        else if (w.key !== undefined && w.key !== c.spec.key) { o.log(`[${w.url}] new device token; reconnecting`); stop(c); conns.set(k, start(w)) }
        else if (w.credential && w.credential !== c.spec.credential) {
          if (c.waiting) { c.spec = { ...c.spec, credential: w.credential }; c.waiting(w.credential) }
          else { stop(c); conns.set(k, start(w)) }
        }
      }
      for (const [k, s] of want) if (!conns.has(k)) { o.log(`joined ${s.url}`); conns.set(k, start(s)) }
    },
    get inflight(): number { let n = 0; for (const c of conns.values()) n += c.executor?.inflight ?? 0; return n },
    urls: (): string[] => [...conns.values()].map((c) => c.spec.url),
    /** The network may have changed: every server reconnects now instead of waiting out its backoff. */
    nudge(): void { for (const c of conns.values()) c.nudge?.() },
    cancelAll(): void { for (const c of conns.values()) c.executor?.cancelAll() },
    /** The daemon is quitting (restart, update, shutdown): supervised coding sessions keep running for the next daemon; nothing else does. */
    detachAll(): void { for (const c of conns.values()) c.executor?.detachAll() },
    /** Abort everything and wait for the transports to finish. */
    async close(): Promise<void> { clearInterval(lease); const all = [...conns.values()]; conns.clear(); for (const c of all) stop(c, true); await Promise.all(all.map((c) => c.done)) },
  }
}

export const specsFrom = (servers: readonly DaemonServer[]): ServerSpec[] => servers.map((s) => ({ url: s.url, credential: s.credential }))
