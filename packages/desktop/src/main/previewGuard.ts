// Pure half of the Preview webview guard (main/preview.ts wires it to Electron): tests load this directly.
import net from 'node:net'
import { hostPortKey, urlPort } from '@boathouse/protocol'
import { v6Words } from '../shared/netGuard'
import { isPreviewNav, isPreviewOrigin } from '../shared/previewUrl'

/** Each Bot gets its own in-memory partition (no `persist:`), so no cookies from the app and none shared between Bots. Anything else the renderer asks for falls back to one shared partition. */
export const previewPartition = (requested?: string): string => (requested && /^(preview-|agentpreview:)[A-Za-z0-9_-]{1,64}$/.test(requested) ? requested : 'preview-shared')

/** The Bot whose agent partition this is, else undefined (an owner Preview partition, or anything else). */
export const agentOfPartition = (partition?: string): string | undefined => /^agentpreview:([A-Za-z0-9_-]{1,64})$/.exec(partition ?? '')?.[1]
/**
 * Chromium resolves the name in `<link rel="dns-prefetch">` (markup, injected by script, or a `Link:` response header) itself, whatever proxy a session is on: measured, a page could put data in a DNS name.
 * Neither the proxy nor webRequest sees it. The one switch that stops it is this Blink setting, which is per process: it is applied to the whole app (owner tabs lose only a speed hint, the address still resolves on navigation).
 * Measured with it on: 0 lookups for the three forms. It does NOT stop a WebRTC TURN/STUN host name being resolved (see docs/bot-tabs-handoff.md), which is why Codex still gets no previews.
 */
export const BLINK_SETTINGS = 'dnsPrefetchingEnabled=false'
/** Whether a request from a preview session is cancelled: the Boathouse server always, and for an agent partition anything outside the approved localhost ports. An owner Preview (`agent` undefined) is never filtered further. */
export const requestCancelled = (agent: string | undefined, url: string, appUrls: string[]): boolean => isAppRequest(url, appUrls) || isAppLoopbackPort(url, appUrls) || (!!agent && !agentPreviews.allows(agent, url))
/** What a preview webContents does with a navigation: an agent's page only goes to approved ports and is never handed to the default browser; an owner's page leaves for the default browser when it is not loopback. */
export const navVerdict = (agent: string | undefined, url: string): 'allow' | 'cancel' | 'external' => (agent ? (agentPreviews.allows(agent, url) ? 'allow' : 'cancel') : isPreviewNav(url) ? 'allow' : 'external')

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

/** Whether a URL host is this computer: localhost and *.localhost (with or without the trailing dot), 127.0.0.0/8, 0.0.0.0/8, ::1, ::, and IPv6 forms that embed those (v4-mapped, v4-compatible, NAT64). The URL parser has already turned decimal, octal and hex IPv4 spellings into dotted form. */
export const isLoopbackHost = (hostname: string): boolean => {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (net.isIPv4(h)) { const a = Number(h.split('.')[0]); return a === 127 || a === 0 }
  const w = net.isIPv6(h) ? v6Words(h) : null
  if (!w) return false
  const head = w.slice(0, 5).every((n) => n === 0)
  const embedded = head && (w[5] === 0 || w[5] === 0xffff) ? w[6]! >> 8 : w.slice(0, 2).join() === '100,65435' && w.slice(2, 6).every((n) => n === 0) ? w[6]! >> 8 : -1 // ::a.b.c.d, ::ffff:a.b.c.d, 64:ff9b::a.b.c.d
  return embedded === 127 || embedded === 0
}

/** Any loopback spelling of this computer (see isLoopbackHost) with the Boathouse server's own port, for owner Previews too: a Bot's text can name `http://[::1]:<port>/` and one click would load the server's unauthenticated routes in the owner's tab. Other hosts on that port are left alone. */
export const isAppLoopbackPort = (url: string, appUrls: string[]): boolean => {
  try {
    const u = new URL(url)
    if (!isLoopbackHost(u.hostname)) return false
    return appUrls.some((a) => urlPort(new URL(a)) === urlPort(u))
  } catch { return false }
}

/** The app's own origins: the server (the relay is on its port) and, in dev, the renderer's dev server. */
export const appOrigins = (server: string): string[] => [server, ...(process.env['ELECTRON_RENDERER_URL'] ? [process.env['ELECTRON_RENDERER_URL']] : [])]

/** Any loopback spelling of the Boathouse server's own port: previews opened by a Bot never reach it, whatever the host is called (isAppRequest compares exact origins only). */
export const isAppPort = (url: string, appUrls: string[]): boolean => {
  try { const p = urlPort(new URL(url)); return appUrls.some((a) => urlPort(new URL(a)) === p) } catch { return false }
}

/**
 * What an agent-driven preview partition gets at the network layer, under the webRequest filter: every address goes to a proxy nothing listens on (port 9, the discard port: a refused
 * connection on loopback, no packet leaves, and no name is resolved for it), except the host:port spellings the owner approved. Chromium bypasses the proxy for loopback by default, which
 * would leave every other local service (and WebRTC, WebTransport, DNS hints, none of which pass webRequest) reachable, so `<-loopback>` removes that and the approved keys come back
 * after it (a later rule wins: the other order breaks the dev server). Proven in e2e/pr/feat-browser-preview-drive.spec.ts. The e2e seam points the proxy at a listener that records.
 */
/** Set by main (preview.ts) from app.isPackaged: this file stays Electron-free. Packaged until told otherwise, so the e2e seam is off by default. */
export const previewEnv = { packaged: true }
export const deadProxy = (): string => (process.env['BOATHOUSE_E2E'] === '1' && !previewEnv.packaged && process.env['BOATHOUSE_PREVIEW_DEAD_PROXY']) || '127.0.0.1:9'
/** A bypass rule without a port matches every port of that host, so a key the owner approved on the default port (`localhost`, no `:port`) goes in as `localhost:80`. */
export const bypassKey = (key: string): string => (/:\d+$/.test(key) ? key : `${key}:80`)
export const proxyConfig = (keys: string[]): { proxyRules: string; proxyBypassRules: string } => ({ proxyRules: `http://${deadProxy()}`, proxyBypassRules: ['<-loopback>', ...keys.map(bypassKey)].join(',') })
/** The part of an Electron Session the guard drives (tests pass a fake). */
export interface PreviewSes { setProxy(c: { mode?: 'direct'; proxyRules?: string; proxyBypassRules?: string }): Promise<void> }
/** `evaluate` text wrapped so the PAGE returns one string of at most EVAL_CAP chars: strings as they are, undefined, circular and BigInt values and thrown errors handled. A page can override JSON.stringify and the like, so main re-checks (boundedEval). */
export const EVAL_CAP = 9000
export const cappedExpression = (expr: string): string => `(async()=>{const C=${EVAL_CAP},cut=(s)=>s.length>C?s.slice(0,C)+'...[cut]':s;const v=await(0,eval)(${JSON.stringify(expr)});if(v===undefined)return'undefined';if(typeof v==='string')return cut(v);if(typeof v==='function'||typeof v==='symbol'||typeof v==='bigint')return cut(String(v));const seen=new WeakSet();let j;try{j=JSON.stringify(v,(k,x)=>{if(typeof x==='bigint'||typeof x==='function'||typeof x==='symbol')return String(x);if(x&&typeof x==='object'){if(seen.has(x))return'[Circular]';seen.add(x)}return x})}catch(e){j=String(v)}return cut(j===undefined?String(v):j)})()`
/** What Runtime.evaluate returned, as main hands it on: only a string, cut to the cap; anything else (an object the page built after overriding the wrapper's helpers) is one fixed error; a CSP that forbids eval says so. */
export const boundedEval = (r: unknown): { result?: { type: 'string'; value: string }; exceptionDetails?: { text: string; exception: { description: string } } } => {
  const err = (m: string) => ({ exceptionDetails: { text: m, exception: { description: m } } })
  const x = (r && typeof r === 'object' ? r : {}) as { result?: { type?: unknown; value?: unknown }; exceptionDetails?: { text?: unknown; exception?: { description?: unknown } } }
  if (x.exceptionDetails) {
    const d = `${typeof x.exceptionDetails.exception?.description === 'string' ? x.exceptionDetails.exception.description : ''} ${typeof x.exceptionDetails.text === 'string' ? x.exceptionDetails.text : ''}`
    return err(/unsafe-eval|EvalError|Content Security Policy/i.test(d) ? "This page's content security policy forbids eval, so evaluate cannot run on it" : (d.trim() || 'The script threw').slice(0, 1000))
  }
  if (x.result?.type !== 'string' || typeof x.result.value !== 'string') return err('The page returned something other than text, so the result was dropped')
  return { result: { type: 'string', value: x.result.value.slice(0, EVAL_CAP + 20) } }
}

/**
 * Previews a Bot opened (agent partition, see agentPartition): always strict. The session is on a proxy nothing listens on (port 9: a refused connection, no packet leaves, no name resolved) with `<-loopback>` first
 * so Chromium's default loopback bypass is gone, and only the approved host:port keys come back after it (a later rule wins: the other order breaks the dev server); the webRequest filter and the navigation checks use `allows`.
 * A request goes out only to a host:port in `grants` (approved for the Bot's current run, set by Boathouse.openPreview) or `home` (what its tabs were opened on, so a page keeps working after the run ends).
 * Proven in e2e/pr/feat-browser-preview-drive.spec.ts. The e2e seam points the proxy at a listener that records.
 */
export class AgentPreviews {
  private grants = new Map<string, Set<string>>()
  private tabs = new Map<string, Map<number, string>>() // agent -> webContents id -> home host:port
  private chain = new Map<string, Promise<void>>()
  private failed = new Set<string>() // arming the proxy failed
  /** The partition's session, set by main (preview.ts). Unset in tests that need no network layer. */
  net?: (agentId: string) => PreviewSes
  /** Settled when the partition's proxy matches the approved keys: await before loading anything in it. */
  ready = async (agentId: string): Promise<void> => { await this.chain.get(agentId); if (this.failed.has(agentId) && this.tabs.get(agentId)?.size) throw new Error('The preview could not be locked to localhost, so it was not opened') } // fails closed
  private keys = (agentId: string): string[] => [...new Set([...(this.grants.get(agentId) ?? []), ...(this.tabs.get(agentId)?.values() ?? [])])]
  /** Queued per Bot so two arms never overlap. */
  arm(agentId: string): void { this.settle(agentId) }
  private settle(agentId: string): void {
    const net = this.net?.(agentId)
    if (!net) return
    const guarded = () => net.setProxy(proxyConfig(this.keys(agentId))).then(() => void this.failed.delete(agentId), () => void this.failed.add(agentId))
    this.chain.set(agentId, (this.chain.get(agentId) ?? Promise.resolve()).then(guarded))
  }
  grant(agentId: string, key: string): void { (this.grants.get(agentId) ?? this.grants.set(agentId, new Set()).get(agentId)!).add(key); this.settle(agentId) }
  granted = (agentId: string, key: string | null): boolean => !!key && !!this.grants.get(agentId)?.has(key)
  addTab(agentId: string, wcId: number, home: string): void { (this.tabs.get(agentId) ?? this.tabs.set(agentId, new Map()).get(agentId)!).set(wcId, home); this.settle(agentId) }
  dropTab(agentId: string, wcId: number): void {
    const m = this.tabs.get(agentId)
    if (!m?.delete(wcId)) return
    if (!m.size) this.tabs.delete(agentId)
    this.settle(agentId)
  }
  /** The run ended (or the relay closed): grants go, the tabs keep their own address. */
  endRun(agentId?: string): void { for (const id of agentId ? [agentId] : [...this.grants.keys()]) { if (this.grants.delete(id) && this.tabs.get(id)?.size) this.settle(id) } }
  /** Tests: forget everything. */
  reset(): void { this.grants.clear(); this.tabs.clear(); this.chain.clear(); this.failed.clear() }
  /** Whether a request or navigation from this Bot's preview partition may go out. about:, data: and blob: carry no network. */
  allows(agentId: string, url: string): boolean {
    let u: URL
    try { u = new URL(url) } catch { return false }
    if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') return true
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ws:' && u.protocol !== 'wss:') return false // key = host:port, so https and wss ride the same host:port grant as http and ws
    if (u.username || u.password) return false
    const key = hostPortKey(u)
    return this.granted(agentId, key) || [...(this.tabs.get(agentId)?.values() ?? [])].includes(key)
  }
}
export const agentPreviews = new AgentPreviews()
/** A preview session was just locked: an agent partition goes on the dead proxy at once with whatever keys are approved (none yet), whoever created it; an owner partition is never proxied. Returns the Bot. */
export const armIfAgent = (partition: string): string | undefined => { const bot = agentOfPartition(partition); if (bot) agentPreviews.arm(bot); return bot }
/** Why a request was cancelled, as the console's failed-loads list says it. */
export const PREVIEW_BLOCKED = 'blocked: a preview opened by a Bot only reaches the localhost ports the owner approved'
/** The same line naming the blocked host:port, so the Bot can tell which service its page called and ask for it with preview_open (a loopback address only: anything else is not a preview port to offer). */
export const previewBlockedText = (url: string): string => { try { const u = new URL(url); return isPreviewOrigin(u.href) ? `${PREVIEW_BLOCKED}; ${u.host} is not approved, call preview_open for it if it is a dev server you need` : PREVIEW_BLOCKED } catch { return PREVIEW_BLOCKED } }
