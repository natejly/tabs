import type { CustomProvider, ModelInfo } from '@boathouse/protocol'
import { isChatModel } from './models.js'
import { failure } from './wire.js'

const trimBase = (u: string) => u.replace(/\/+$/, '')
const num = (...v: unknown[]): number | undefined => { for (const x of v) { const n = typeof x === 'string' ? Number(x) : x; if (typeof n === 'number' && Number.isFinite(n) && n > 0) return n } return undefined }
/** OpenRouter-style prices are USD per token as strings; per 1M here. */
const perM = (v: unknown): number | undefined => { const n = num(v); return n === undefined ? undefined : Math.round(n * 1e6 * 1e4) / 1e4 }

/** GET <base>/models of an OpenAI-compatible endpoint. Context window, vision and prices are taken only when the endpoint says so. */
export async function listCustom(p: Pick<CustomProvider, 'id' | 'name' | 'baseUrl'>, key: string | undefined, f: typeof fetch = fetch): Promise<ModelInfo[]> {
  const res = await f(`${trimBase(p.baseUrl)}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw await failure(p.name, res)
  const j = (await res.json()) as { data?: any[] } | any[]
  const rows = Array.isArray(j) ? j : j.data ?? []
  return rows
    .filter((m) => typeof m?.id === 'string' && isChatModel(m.id))
    .map((m): ModelInfo => {
      const mods: unknown = m.architecture?.input_modalities
      const vision = Array.isArray(mods) ? mods.includes('image') : undefined
      const priceIn = perM(m.pricing?.prompt), priceOut = perM(m.pricing?.completion)
      const contextWindow = num(m.context_length, m.context_window, m.max_model_len, m.top_provider?.context_length)
      return { id: `${p.id}:${m.id}`, label: m.id, ...(contextWindow ? { contextWindow } : {}), ...(vision !== undefined ? { vision } : {}), ...(priceIn !== undefined ? { priceIn } : {}), ...(priceOut !== undefined ? { priceOut } : {}) }
    })
    .sort((a, b) => a.label.localeCompare(b.label))
}
