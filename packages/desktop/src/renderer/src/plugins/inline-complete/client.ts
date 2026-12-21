// POST /api/complete. The body mirrors the server's strict schema (S/plugins/inline-complete/route.ts bodySchema): an extra field is a 400.
// The caller passes `req` (api.ts), so this file has no window dependency and the tests give it a fake.

/** Every field the server accepts; the client test checks `CompleteRequest` against this one list. */
export const BODY_FIELDS = ['streamId', 'surface', 'mode', 'prefix', 'suffix', 'path', 'language', 'recent', 'maxLines'] as const

export interface CompleteRequest {
  streamId: string
  surface: 'editor' | 'composer' | 'coding-composer' | 'terminal'
  mode: 'line' | 'next-prompt'
  prefix: string
  suffix: string
  path?: string
  language?: string
  recent?: string[]
  maxLines: number
}

export type Paused = 'off' | 'slow' | 'cap' | 'budget'
export type CompleteResult =
  | { kind: 'text'; text: string; model: string; strategy: string; ms: number }
  | { kind: 'none' }
  | { kind: 'paused'; paused: Paused; until?: number }
  | { kind: 'failed'; status?: number }
  | { kind: 'aborted' }

export const TIMEOUT_MS = 3000

type Req = <T>(method: string, path: string, body?: unknown, raw?: undefined, asText?: boolean, timeoutMs?: number, opts?: { signal?: AbortSignal; quiet?: boolean }) => Promise<T>

/** One call. A 429 and a 204 are answers, not failures; a network error, a timeout and a 5xx are. A 401 stays a failure and never marks the sign-in expired (`quiet`). */
export async function complete(req: Req, body: CompleteRequest, signal: AbortSignal): Promise<CompleteResult> {
  try {
    const r = await req<{ text?: string; model?: string; strategy?: string; ms?: number } | undefined>('POST', '/api/complete', body, undefined, false, TIMEOUT_MS, { signal, quiet: true })
    if (signal.aborted) return { kind: 'aborted' }
    if (!r || typeof r.text !== 'string' || !r.text) return { kind: 'none' }
    return { kind: 'text', text: r.text, model: r.model ?? '', strategy: r.strategy ?? '', ms: r.ms ?? 0 }
  } catch (e) {
    if (signal.aborted) return { kind: 'aborted' }
    const status = (e as { status?: unknown }).status
    if (status === 429) {
      try {
        const j = JSON.parse(String((e as Error).message)) as { paused?: Paused; until?: number }
        if (j.paused) return { kind: 'paused', paused: j.paused, ...(typeof j.until === 'number' ? { until: j.until } : {}) }
      } catch { /* an unreadable 429 pauses the surface like "off" */ }
      return { kind: 'paused', paused: 'off' }
    }
    return { kind: 'failed', ...(typeof status === 'number' ? { status } : {}) }
  }
}
