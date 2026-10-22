import { hostname } from 'node:os'
import { machineId } from './daemon'
import { setRemoteServer } from './local-settings'
import { normalizeServerUrl } from './remote'

/** Redeems a pairing code with the home server; on success this desktop switches to Remote with its own device token. */
export async function pairWithHome(s: { url: string; code: string }): Promise<{ ok: boolean; error?: string }> {
  const n = normalizeServerUrl(String(s?.url))
  if ('error' in n) return { ok: false, error: n.error } // warning (http to non-local) is ignored: Tailscale serve is https
  try {
    const r = await fetch(`${n.url}/pair/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: String(s.code).trim(), label: hostname(), platform: process.platform, machineId: machineId() }),
      signal: AbortSignal.timeout(15_000),
    })
    const j = (await r.json().catch(() => null)) as { deviceToken?: string; error?: string; message?: string } | null
    if (!r.ok || !j?.deviceToken) return { ok: false, error: j?.error ?? j?.message ?? `Pairing failed (${r.status})` }
    setRemoteServer({ url: n.url, token: j.deviceToken })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : "Can't reach that address" }
  }
}
