// Rotates this computer's device token on a paired server when the renderer sees a 401 (POST /api/devices/me/refresh, plugins/devices). Deps are injected so it runs without Electron.

export interface RefreshDeps {
  /** The remote this run talks to; null on the local server (owner token, nothing to rotate). */
  remote(): { url: string; token: string } | null
  fetch: typeof fetch
  /** Store the new token in settings.json (0600) for the next launch. */
  persist(url: string, token: string): void
  /** Use it for every later main-process call (events stream, Touch ID posts) in this run. */
  adopt(token: string): void
}
export type RefreshResult = { ok: boolean; remote: boolean; status?: number }

let inflight: Promise<RefreshResult> | null = null

export function refreshDeviceToken(d: RefreshDeps): Promise<RefreshResult> {
  const r = d.remote()
  if (!r) return Promise.resolve({ ok: false, remote: false })
  inflight ??= (async (): Promise<RefreshResult> => {
    try {
      const res = await d.fetch(`${r.url}/api/devices/me/refresh`, { method: 'POST', headers: { authorization: `Bearer ${r.token}` }, signal: AbortSignal.timeout(15_000) })
      if (!res.ok) return { ok: false, remote: true, status: res.status } // 401: revoked or expired for good; 400: an owner token has nothing to rotate
      const j = (await res.json().catch(() => null)) as { deviceToken?: unknown } | null
      if (typeof j?.deviceToken !== 'string' || !j.deviceToken) return { ok: false, remote: true, status: res.status }
      d.persist(r.url, j.deviceToken)
      d.adopt(j.deviceToken)
      return { ok: true, remote: true }
    } catch {
      return { ok: false, remote: true }
    } finally {
      inflight = null
    }
  })()
  return inflight
}
