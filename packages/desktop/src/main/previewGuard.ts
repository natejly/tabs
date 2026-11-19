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

/** Any loopback spelling of the Boathouse server's own port: previews opened by a Bot never reach it, whatever the host is called (isAppRequest compares exact origins only). */
export const isAppPort = (url: string, appUrls: string[]): boolean => {
  try { const p = new URL(url).port || '80'; return appUrls.some((a) => (new URL(a).port || '80') === p) } catch { return false }
}

/**
 * Previews a Bot opened or drives (partition `preview-<agentId>`). While any such tab exists, the whole partition is loopback-only for every request:
 * a request goes out only to a host:port in `grants` (approved for the Bot's current run, set by Boathouse.openPreview) or `home` (what its tabs were opened on, so a
 * page keeps working after the run ends). Anything else is cancelled: public hosts, other ports, the Boathouse server.
 * An owner-opened Preview in the same partition gets the same rule while an agent tab exists (the stricter one wins); with none, today's behaviour.
 */
export class AgentPreviews {
  private grants = new Map<string, Set<string>>()
  private tabs = new Map<string, Map<number, string>>() // agent -> webContents id -> home host:port
  driven = (agentId: string): boolean => (this.tabs.get(agentId)?.size ?? 0) > 0
  grant(agentId: string, key: string): void { (this.grants.get(agentId) ?? this.grants.set(agentId, new Set()).get(agentId)!).add(key) }
  granted = (agentId: string, key: string | null): boolean => !!key && !!this.grants.get(agentId)?.has(key)
  addTab(agentId: string, wcId: number, home: string): void { (this.tabs.get(agentId) ?? this.tabs.set(agentId, new Map()).get(agentId)!).set(wcId, home) }
  dropTab(agentId: string, wcId: number): void { const m = this.tabs.get(agentId); m?.delete(wcId); if (m && !m.size) this.tabs.delete(agentId) }
  /** The run ended (or the relay closed): grants go, the tabs keep their own address. */
  endRun(agentId?: string): void { if (agentId) this.grants.delete(agentId); else this.grants.clear() }
  /** Tests: forget everything. */
  reset(): void { this.grants.clear(); this.tabs.clear() }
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
