import type { DaemonServer, RequestFrame, UcHelloRequest } from '@tabs/protocol'
import { hostLoad } from './load.js'
import { livePids } from './spawn.js'
import type { AuditFn } from './audit.js'
import { describeError } from './errors.js'
import { createExecutor, type DaemonSettings } from './executor.js'
import { applyRemote, type Remote } from './permission.js'
import { sameServer, urlKey } from './servers.js'
import { createTransport, type TransportOpts } from './transport.js'

/** A server to serve. `credential` is used as given; `mint` fetches (and, on a 401, re-fetches) one from a token this process holds. With neither, `needCredential` is asked. */
/** `key`: fingerprint of the token its credentials come from; with `mint`, a different one for the same server reconnects (a re-join swapped the device token). */
export interface ServerSpec {
  url: string
  credential?: string
  /** Its error, and that of `at`, says `revoked` when that server's owner removed this computer there. */
  mint?: (at: string) => Promise<string>
  key?: string
  /** The server's other addresses, and those it had before (`was`, never connected to): its sessions here may be filed under any. */
  also?: readonly string[]
  was?: readonly string[]
  /** With `mint`: the address to use now (`now` is the one in use), asked before every mint; it throws when nothing there may be given the token. */
  at?: (now?: string) => Promise<string>
  /** This computer's own server: never the same as a joined one, whatever address they share. */
  own?: boolean
  /** The app's own entry for it: decides which server it is (servers.ts sameServer). */
  id?: string
}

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
  /** The same for spawns the owner started (a coding session they opened): the owner's computer may be closed for hours and the session should be there when it opens again. Default: never. Only an explicit Stop (or the session ending) kills a coding session's process; losing the server, or a link, does not (env TABS_OWNER_SPAWN_LEASE_MS sets a limit). */
  ownerLeaseMs?: number
  /** How often the lease is checked (tests). */
  leaseCheckMs?: number
  /** A server missing from the list the app sent: is it only out of reach (true: its connection and sessions stay), or may it not run things here any more? `listedAt`: when it was last on the list. Unset: missing means gone. */
  onlyAway?: (spec: ServerSpec, listedAt: number) => boolean
  /** The app's entry a connection was made for is off the list, and another pairing with that server is there: may what runs here for that entry go on? Unset: yes. */
  mayStill?: (spec: ServerSpec, listedAt: number) => boolean
  /** Is this still an entry of the app's? One that is not (the app lost its list, and the server was paired again) does not decide which server a connection is to. Unset: yes. */
  known?: (id: string) => boolean
  /** A server's owner removed this computer there: what ran here for it was ended. */
  onRevoked?: (spec: ServerSpec) => void
  /** Each server's connection state as it changes (null: the server was removed). Feeds daemon-status.json. */
  onStatus?: (url: string, s: { state: 'connecting' | 'connected' | 'error'; error?: string } | null) => void
}

interface Conn { spec: ServerSpec; /** The address in use. */ at?: string; listed: number; transport?: ReturnType<typeof createTransport>; asked: number; up?: boolean; ac: AbortController; executor?: ReturnType<typeof createExecutor>; nudge?: () => void; lastContact: number; waiting?: (c: string) => void; done: Promise<void> }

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
  const conns = new Set<Conn>()
  const leaseMs = o.leaseMs ?? 10 * 60_000
  const ownerLeaseMs = Math.max(leaseMs, o.ownerLeaseMs ?? (Number(process.env.TABS_OWNER_SPAWN_LEASE_MS) || Infinity))
  const LINK_MS = 45_000 // the watch stream's heartbeat is 10 s and the safety poll 15 s: this long with no exchange means no server
  const lease = setInterval(() => {
    for (const c of conns) {
      const idle = Date.now() - c.lastContact, away = Math.min(LINK_MS, leaseMs)
      c.executor?.setLink(idle < away)
      if (idle > away && c.at && c.transport && c.spec.at && (c.spec.own || c.spec.also?.length) && Date.now() - c.asked > away) { // its address went silent: another one may answer (`at` of this computer's own server looks up where it is now, so it needs no list)
        const from = c.at, spec = c.spec
        c.asked = Date.now()
        void asked(c, async () => {
          const u = await spec.at!(from)
          if (u === from) return
          const credential = await spec.mint!(u)
          if (conns.has(c) && c.at === from && c.spec.key === spec.key) move(c, c.spec, u, credential)
        }).catch(() => {}) // asked again next time
      }
      for (const [ms, owner] of [[leaseMs, false], [ownerLeaseMs, true]] as const) {
        if (idle > ms && c.executor?.spawnOwners().some((x) => x === owner)) {
          o.log(`[${c.spec.url}] no contact for ${Math.round(ms / 1000)} s; killing its ${owner ? "owner's " : ''}spawned processes`)
          c.executor!.cancelSpawns((x) => x === owner)
        }
      }
    }
  }, o.leaseCheckMs ?? Math.min(30_000, Math.max(50, leaseMs / 4), 5000))
  lease.unref()

  /** Asks a server for its address or a credential. When it says, at any of its addresses, that its owner removed this computer, what runs here for it ends: it is not away, nobody there will ask for that again. */
  async function asked<T>(c: Conn, ask: () => Promise<T>): Promise<T> {
    try { return await ask() } catch (e) {
      if ((e as { revoked?: boolean }).revoked && conns.has(c)) {
        if (c.executor?.inflight) o.log(`[${c.spec.url}] the server removed this computer; ending what runs here for it`)
        c.executor?.cancelAll()
        o.onRevoked?.(c.spec)
      }
      throw e
    }
  }

  async function serve(c: Conn, before?: Promise<unknown>): Promise<void> {
    const { spec } = c, sig = c.ac.signal // c.spec is the one to use for what can change while it runs: its addresses
    const tag = (m: string) => o.log(`[${c.spec.url}] ${m}`)
    const status = (st: 'connecting' | 'connected' | 'error', error?: string) => {
      if (sig.aborted) return
      c.up = st === 'connected'
      if (!c.up && [...conns].some((x) => x !== c && x.up && urlKey(x.spec.url) === urlKey(c.spec.url))) return // this computer's own server and a joined one at one address: the one that is connected speaks for it
      o.onStatus?.(c.spec.url, { state: st, ...(error ? { error } : {}) })
    }
    status('connecting')
    let credential = spec.credential
    let lastMint = 0
    const mint = (at: string): Promise<string> => { lastMint = Date.now(); return asked(c, () => c.spec.mint!(at)) }
    const at = async (now?: string): Promise<string> => (c.spec.at ? asked(c, () => c.spec.at!(now)) : c.at ?? spec.url)
    let said = ''
    for (let backoff = 1000; !credential && !sig.aborted; backoff = Math.min(backoff * 2, 30_000)) {
      try { c.at = await at(); credential = await mint(c.at) } catch (e) {
        c.at = undefined
        const why = describeError(e)
        status('error', why)
        if (why !== said) tag(`credential: ${why}; retrying`) // once, not on every retry
        said = why
        await sleep(jitter(backoff), sig)
      }
    }
    await before
    if (!credential || sig.aborted) return
    c.at ??= spec.url
    if (urlKey(c.at) !== urlKey(spec.url)) tag(`using its address ${c.at}`)
    let remote: Remote | undefined // what THIS server's owner chose for this computer; the local ceiling still caps it
    const onConfig = (r: Remote) => {
      const next = { permission: r.permission, name: r.name ?? remote?.name }
      if (next.permission !== (remote?.permission ?? null)) o.audit?.({ ev: 'remote-permission', server: c.spec.url, permission: next.permission, ceiling: o.getSettings().localToolPermissionCeiling ?? null })
      remote = next
    }
    const onUnauthorized = async (): Promise<string> => {
      if (Date.now() - lastMint < REMINT_GAP_MS) throw new Error('credential rejected again right after a mint') // the transport waits before it tries again: two connections to one server would replace each other's without end
      if (c.spec.mint) {
        tag('server rejected credential (401); re-minting')
        const u = await at(c.at), got = await mint(u)
        if (u !== c.at) move(c, c.spec, u, got)
        return got
      }
      if (!o.needCredential) { tag('server rejected credential (401); exiting'); return o.onFatal!(c.spec.url) }
      tag('server rejected credential (401); asking for a new one')
      return new Promise<string>((res, rej) => {
        const t = setTimeout(() => { c.waiting = undefined; rej(new Error('no new credential came back')) }, NEED_TIMEOUT_MS)
        c.waiting = (n) => { clearTimeout(t); c.waiting = undefined; lastMint = Date.now(); res(n) }
        o.needCredential!(c.spec.url)
      })
    }
    const t = createTransport({
      serverUrl: c.at, credential, machineId: o.machineId, signal: sig, onConfig, onUnauthorized,
      hello: () => ({ ...o.hello(), liveSpawns: c.executor?.liveSpawns() ?? [] }), // per server: its own spawns, so it can reconcile
      load: () => hostLoad(livePids),
      onContact: () => { c.lastContact = Date.now(); c.executor?.setLink(true) },
      onStatus: (st) => (st.connected ? status('connected') : status('error', st.error)),
      log: tag, debug: (m) => o.debug?.(`[${c.spec.url}] ${m}`), ...o.transport,
    })
    c.transport = t
    c.executor = createExecutor({ getSettings: () => applyRemote(o.getSettings(), remote), send: t.send, ...(o.audit ? { audit: o.audit } : {}), ...o.executor, get serverUrls() { return [c.spec.url, ...(c.spec.also ?? []), ...(c.spec.was ?? [])] }, get serverId() { return c.spec.id } })
    c.nudge = t.nudge
    await c.executor.adopted // spawns a previous daemon left running are ours again before the first hello
    await t.run((f: RequestFrame) => c.executor!.handle(f))
  }

  function stop(c: Conn, detach = false) { if (detach) c.executor?.detachAll(); else c.executor?.stop(); c.ac.abort(); conns.delete(c) }
  function start(spec: ServerSpec, before?: Promise<unknown>, listed = Date.now()): void {
    const c: Conn = { spec, listed, ac: new AbortController(), done: Promise.resolve(), lastContact: Date.now(), asked: 0 }
    conns.add(c)
    c.done = serve(c, before).catch((e) => o.log(`[${spec.url}] stopped: ${(e as Error).message}`))
  }
  /** The same server at another address, or with a new credential, over the connection it has: commands and sessions go on, and nothing is sent or run twice. */
  function move(c: Conn, spec: ServerSpec, at: string, credential: string): void {
    if (spec.url !== c.spec.url) o.onStatus?.(c.spec.url, null)
    if (urlKey(at) !== urlKey(c.at ?? '')) o.log(`[${spec.url}] is reached at ${at} now`)
    c.spec = spec; c.at = at; c.up = false
    o.onStatus?.(spec.url, { state: 'connecting' })
    c.transport!.move(at, credential)
    c.waiting?.(credential)
  }
  /** The same server again (another token, or the address in use was taken off it): its coding sessions run on and the new connection takes them over. */
  function restart(c: Conn, spec = c.spec): void {
    if (!conns.has(c)) return
    stop(c, true)
    if (spec.url !== c.spec.url) o.onStatus?.(c.spec.url, null)
    start(spec, c.executor?.adopted.then(() => new Promise((r) => setImmediate(r))), c.listed) // once it has let go of them: two connections to one session's supervisor throw each other out
  }

  return {
    /**
     * Make the live connections match `specs` (listed at `at`): new ones start, missing ones stop (their running commands are cancelled) unless they are only away. A changed address or credential moves the connection
     * (or answers a pending 401 request), a changed token makes a new one.
     */
    sync(specs: readonly ServerSpec[], at = Date.now()): void {
      const free = new Map([...conns].map((c) => [c, c.spec.id && o.known?.(c.spec.id) === false ? { ...c.spec, id: undefined } : c.spec])), now: (Conn | undefined)[] = specs.map(() => undefined)
      const leave = (c: Conn): void => { o.log(`left ${c.spec.url}`); stop(c); o.onStatus?.(c.spec.url, null) }
      for (const how of [3, 2, 1]) for (const [i, s] of specs.entries()) if (!now[i]) { // the surest first
        const c = [...free].find(([, x]) => !!x.own === !!s.own && sameServer(x, s) === how)?.[0]
        if (c) { free.delete(c); now[i] = c }
      }
      for (const c of free.keys()) if (!o.onlyAway?.(c.spec, c.listed)) leave(c)
      for (const [i, w] of specs.entries()) {
        let c = now[i]
        if (c?.spec.id && c.spec.id !== w.id && o.mayStill?.(c.spec, c.listed) === false) { leave(c); c = undefined }
        if (!c) { o.log(`joined ${w.url}`); start(w, undefined, at); continue }
        c.listed = at
        const moved = urlKey(w.url) !== urlKey(c.spec.url), listed = [w.url, ...(w.also ?? [])].some((u) => urlKey(u) === urlKey(c.at ?? ''))
        if (w.credential) {
          if (!moved && w.credential === c.spec.credential) c.spec = w
          else if (c.transport) move(c, w, w.url, w.credential)
          else { o.log(`[${c.spec.url}] is at ${w.url} now; reconnecting`); restart(c, w) }
        } else if (w.key !== c.spec.key) { o.log(`[${w.url}] new device token; reconnecting`); restart(c, w) }
        else if (moved || (c.at && !listed)) { // it finds its own address: the one in use stays while it is still one of them
          if (c.at && listed) { o.onStatus?.(c.spec.url, null); c.spec = w; o.onStatus?.(w.url, { state: c.up ? 'connected' : 'connecting' }) }
          else { o.log(`[${c.spec.url}] is at ${w.url} now; reconnecting`); restart(c, w) }
        } else c.spec = w
      }
    },
    get inflight(): number { let n = 0; for (const c of conns) n += c.executor?.inflight ?? 0; return n },
    urls: (): string[] => [...conns].map((c) => c.spec.url),
    /** The network may have changed: every server reconnects now instead of waiting out its backoff. */
    nudge(): void { for (const c of conns) c.nudge?.() },
    cancelAll(): void { for (const c of conns) c.executor?.cancelAll() },
    /** The daemon is quitting (restart, update, shutdown): supervised coding sessions keep running for the next daemon; nothing else does. */
    detachAll(): void { for (const c of conns) c.executor?.detachAll() },
    /** Abort everything and wait for the transports to finish. */
    async close(): Promise<void> { clearInterval(lease); const all = [...conns]; for (const c of all) stop(c, true); await Promise.all(all.map((c) => c.done)) },
  }
}

export const specsFrom = (servers: readonly DaemonServer[]): ServerSpec[] => servers.map((s) => ({ url: s.url, credential: s.credential, ...(s.id ? { id: s.id } : {}), ...(s.also?.length ? { also: s.also } : {}), ...(s.was?.length ? { was: s.was } : {}), ...(s.own ? { own: true } : {}) }))
