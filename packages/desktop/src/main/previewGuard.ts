// Pure half of the Preview webview guard (main/preview.ts wires it to Electron): tests load this directly.
import { isPreviewOrigin } from '../shared/previewUrl'

/** Each Bot gets its own in-memory partition (no `persist:`), so no cookies from the app and none shared between Bots. Anything else the renderer asks for falls back to one shared partition. */
export const previewPartition = (requested?: string): string => (requested && /^preview-[A-Za-z0-9_-]{1,64}$/.test(requested) ? requested : 'preview-shared')

/**
 * will-attach-webview: the renderer is trusted to ask, not to configure. Returns false (caller prevents the attach) unless the first
 * src is an allowed origin; otherwise overwrites every security-relevant preference and the partition.
 */
export function guardAttach(prefs: Record<string, unknown>, params: { src?: string; partition?: string }): boolean {
  if (!isPreviewOrigin(params.src ?? '')) return false
  delete prefs['preload']
  delete prefs['preloadURL']
  Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, enableRemoteModule: false })
  params.partition = previewPartition(params.partition)
  return true
}

/** The Boathouse server's own origin: a preview page must not reach it (auth is a bearer token, but unauthenticated routes such as pairing exist). */
export const isAppRequest = (url: string, appUrls: string[]): boolean => {
  try { const o = new URL(url).origin; return appUrls.some((a) => new URL(a).origin === o) } catch { return false }
}

/** The app's own origins: the server (the relay is on its port) and, in dev, the renderer's dev server. */
export const appOrigins = (server: string): string[] => [server, ...(process.env['ELECTRON_RENDERER_URL'] ? [process.env['ELECTRON_RENDERER_URL']] : [])]

/** Any loopback spelling of the Boathouse server's own port: previews opened by a Bot never reach it, whatever the host is called (isAppRequest compares exact origins only). */
export const isAppPort = (url: string, appUrls: string[]): boolean => {
  try { const p = new URL(url).port || '80'; return appUrls.some((a) => (new URL(a).port || '80') === p) } catch { return false }
}

/**
 * What an agent-driven preview partition gets at the network layer, under the webRequest filter: every address goes to a proxy nothing listens on (port 9, the discard port: a refused
 * connection on loopback, no packet leaves, and no name is resolved for it), except the host:port spellings the owner approved. Chromium bypasses the proxy for loopback by default, which
 * would leave every other local service (and WebRTC, WebTransport, DNS hints, none of which pass webRequest) reachable, so `<-loopback>` removes that and the approved keys come back
 * after it (a later rule wins: the other order breaks the dev server). Proven in e2e/pr/feat-browser-preview-drive.spec.ts. The e2e seam points the proxy at a listener that records.
 */
export const deadProxy = (): string => (process.env['BOATHOUSE_E2E'] === '1' && process.env['BOATHOUSE_PREVIEW_DEAD_PROXY']) || '127.0.0.1:9'
export const proxyConfig = (keys: string[]): { proxyRules: string; proxyBypassRules: string } => ({ proxyRules: `http://${deadProxy()}`, proxyBypassRules: ['<-loopback>', ...keys].join(',') })
/** The part of an Electron Session the guard drives (tests pass a fake). */
export interface PreviewSes { setProxy(c: { mode?: 'direct'; proxyRules?: string; proxyBypassRules?: string }): Promise<void>; clearStorageData(): Promise<void>; clearCache(): Promise<void> }
/** `evaluate` text wrapped so the PAGE returns one string of at most EVAL_CAP chars (a value of tens of MB never crosses CDP, main and the relay): strings as they are, undefined, circular and BigInt values and thrown errors handled. */
export const EVAL_CAP = 9000
export const cappedExpression = (expr: string): string => `(async()=>{const C=${EVAL_CAP},cut=(s)=>s.length>C?s.slice(0,C)+'...[cut]':s;const v=await(0,eval)(${JSON.stringify(expr)});if(v===undefined)return'undefined';if(typeof v==='string')return cut(v);if(typeof v==='function'||typeof v==='symbol'||typeof v==='bigint')return cut(String(v));const seen=new WeakSet();let j;try{j=JSON.stringify(v,(k,x)=>{if(typeof x==='bigint'||typeof x==='function'||typeof x==='symbol')return String(x);if(x&&typeof x==='object'){if(seen.has(x))return'[Circular]';seen.add(x)}return x})}catch(e){j=String(v)}return cut(j===undefined?String(v):j)})()`

/**
 * Previews a Bot opened or drives (partition `preview-<agentId>`). While any such tab exists, the whole partition is loopback-only for every request:
 * a request goes out only to a host:port in `grants` (approved for the Bot's current run, set by Boathouse.openPreview) or `home` (what its tabs were opened on, so a
 * page keeps working after the run ends). Anything else is cancelled: public hosts, other ports, the Boathouse server.
 * An owner-opened Preview in the same partition gets the same rule while an agent tab exists (the stricter one wins); with none, today's behaviour.
 */
export class AgentPreviews {
  private grants = new Map<string, Set<string>>()
  private tabs = new Map<string, Map<number, string>>() // agent -> webContents id -> home host:port
  private draining = new Set<string>() // the last tab closed and the partition is being emptied: still strict until that is done
  private chain = new Map<string, Promise<void>>()
  private failed = new Set<string>() // arming the proxy failed
  /** The partition's session, set by main (preview.ts). Unset in tests that need no network layer. */
  net?: (agentId: string) => PreviewSes
  driven = (agentId: string): boolean => (this.tabs.get(agentId)?.size ?? 0) > 0 || this.draining.has(agentId)
  /** Settled when the partition's proxy and storage match who is driving it: await before loading anything in a driven partition. */
  ready = async (agentId: string): Promise<void> => { await this.chain.get(agentId); if (this.failed.has(agentId) && this.tabs.get(agentId)?.size) throw new Error('The preview could not be locked to localhost, so it was not opened') } // fails closed
  private keys = (agentId: string): string[] => [...new Set([...(this.grants.get(agentId) ?? []), ...(this.tabs.get(agentId)?.values() ?? [])])]
  /** Queued per Bot so arming and emptying never overlap. Driven: the dead proxy with the approved keys. Not driven: storage and cache are emptied (service workers, IndexedDB, localStorage: a page could keep what it saw for an owner-opened Preview to send later) BEFORE the proxy and the strict filter lift. */
  private settle(agentId: string): void {
    const net = this.net?.(agentId)
    if (!net) return
    const run = async () => {
      if (this.tabs.get(agentId)?.size) { this.draining.delete(agentId); await net.setProxy(proxyConfig(this.keys(agentId))); return }
      if (!this.draining.has(agentId)) return
      await net.clearStorageData(); await net.clearCache()
      if (!this.tabs.get(agentId)?.size) await net.setProxy({ mode: 'direct' })
      this.draining.delete(agentId)
    }
    const guarded = () => run().then(() => void this.failed.delete(agentId), () => void this.failed.add(agentId))
    this.chain.set(agentId, (this.chain.get(agentId) ?? Promise.resolve()).then(guarded))
  }
  grant(agentId: string, key: string): void { (this.grants.get(agentId) ?? this.grants.set(agentId, new Set()).get(agentId)!).add(key); if (this.driven(agentId)) this.settle(agentId) }
  granted = (agentId: string, key: string | null): boolean => !!key && !!this.grants.get(agentId)?.has(key)
  addTab(agentId: string, wcId: number, home: string): void { (this.tabs.get(agentId) ?? this.tabs.set(agentId, new Map()).get(agentId)!).set(wcId, home); this.settle(agentId) }
  dropTab(agentId: string, wcId: number): void {
    const m = this.tabs.get(agentId)
    if (!m?.delete(wcId)) return
    if (!m.size) { this.tabs.delete(agentId); if (this.net) this.draining.add(agentId) }
    this.settle(agentId)
  }
  /** The run ended (or the relay closed): grants go, the tabs keep their own address. */
  endRun(agentId?: string): void { for (const id of agentId ? [agentId] : [...this.grants.keys()]) { if (this.grants.delete(id) && this.tabs.get(id)?.size) this.settle(id) } }
  /** Tests: forget everything. */
  reset(): void { this.grants.clear(); this.tabs.clear(); this.draining.clear(); this.chain.clear(); this.failed.clear() }
  /** Whether a request or navigation from this Bot's preview partition may go out. about:, data: and blob: carry no network. */
  allows(agentId: string, url: string): boolean {
    let u: URL
    try { u = new URL(url) } catch { return false }
    if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') return true
    if (u.protocol !== 'http:' && u.protocol !== 'ws:') return false
    if (u.username || u.password) return false
    const key = u.host
    return this.granted(agentId, key) || [...(this.tabs.get(agentId)?.values() ?? [])].includes(key)
  }
}
export const agentPreviews = new AgentPreviews()
/** Why a request was cancelled, as the console's failed-loads list says it. */
export const PREVIEW_BLOCKED = 'blocked: a preview opened by a Bot only reaches the localhost ports the owner approved'
