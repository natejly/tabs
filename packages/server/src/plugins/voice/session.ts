import { sessionUpdate } from './realtime.js'
import { VoiceError, isQuota, unreachable, upstreamError } from './errors.js'
import { getOpenAiKey } from './key.js'
import type { Deps } from './transcriber.js'

/** OpenAI mints the token. The phone dials this socket itself. The API key never leaves the server. */
export const CLIENT_SECRETS = 'https://api.openai.com/v1/realtime/client_secrets'
export const REALTIME_WS = 'wss://api.openai.com/v1/realtime?model=gpt-realtime'
const TTL = 600

export function clientSecretBody(voice: string) {
  return {
    expires_after: { anchor: 'created_at', seconds: TTL },
    session: { ...sessionUpdate(voice, 500).session, model: 'gpt-realtime' },
  }
}

export interface RealtimeTicket { token: string; expiresAt: number; url: string; voice: string }

/** A short-lived `ek_` token. Refuses to return anything that contains the API key. */
export async function mintRealtimeSession(o: { key?: string; voice: string; fetch: typeof fetch }): Promise<RealtimeTicket> {
  const key = o.key
  if (!key) throw new VoiceError(503, 'no_key', 'Hands-free voice needs an OpenAI key on your Mac.')
  let res: Response
  try {
    res = await o.fetch(CLIENT_SECRETS, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(clientSecretBody(o.voice)),
    })
  } catch { throw unreachable() }
  if (!res.ok) throw upstreamError(res.status, res.status === 429 && (await isQuota(res)))
  const j = (await res.json().catch(() => ({}))) as { value?: unknown; expires_at?: unknown; client_secret?: { value?: unknown; expires_at?: unknown } }
  const token = typeof j.value === 'string' ? j.value : j.client_secret?.value
  const expiresAt = typeof j.expires_at === 'number' ? j.expires_at : j.client_secret?.expires_at
  if (typeof token !== 'string' || !token.startsWith('ek_') || token.includes(key)) throw new VoiceError(502, 'provider', 'Voice failed. Try again.')
  if (typeof expiresAt !== 'number') throw new VoiceError(502, 'provider', 'Voice failed. Try again.')
  return { token, expiresAt, url: REALTIME_WS, voice: o.voice }
}

export function realtimeSessionFor(ctx: Parameters<typeof getOpenAiKey>[0], voice: string, deps: Deps = {}) {
  return mintRealtimeSession({ key: getOpenAiKey(ctx), voice, fetch: deps.fetch ?? ((u, i) => globalThis.fetch(u, i)) })
}
