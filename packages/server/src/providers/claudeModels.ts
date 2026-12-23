import { CLAUDE_SEED, idFromDisplay, isClaudeAlias, isClaudeId, mergeClaudeIds } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'

/**
 * The Claude plan's model list, discovered: every registered source (the CLI's own supportedModels, the models endpoint) is asked under
 * a timeout and the answers merged. The seed (protocol CLAUDE_SEED) is used only when every source fails or finds nothing.
 */
export type ClaudeModelSource = (ctx: Ctx) => Promise<string[]>
const sources = new Map<string, ClaudeModelSource>()
/** A plugin adds a way to list Claude models. Returns the remover. Replacing a source forgets the cache. */
export const addClaudeModelSource = (name: string, fn: ClaudeModelSource): (() => void) => {
  sources.set(name, fn); cache.clear()
  return () => { if (sources.get(name) === fn) { sources.delete(name); cache.clear() } }
}

/** Fields so a test can shorten them. */
export const claudeModelTimes = { okMs: 10 * 60_000, failMs: 60_000, sourceMs: 20_000, waitMs: 5_000 }
interface Entry { at: number; ids: string[]; discovered: boolean }
const cache = new Map<string, Entry>()
const inflight = new Map<string, Promise<Entry>>()
const keyOf = (ctx: Ctx): string => ctx.cfg.dataRoot
export const forgetClaudeModels = (): void => { cache.clear(); inflight.clear() }

/** `unref` for background work only: a caller awaiting the answer must keep the process alive until it comes. */
const within = <T>(p: Promise<T>, ms: number, unref = false): Promise<T> => new Promise<T>((ok, no) => {
  const t = setTimeout(() => no(new Error('timed out')), ms); if (unref) t.unref?.()
  p.then((v) => { clearTimeout(t); ok(v) }, (e) => { clearTimeout(t); no(e) })
})

async function discover(ctx: Ctx): Promise<Entry> {
  const got = await Promise.allSettled([...sources.values()].map((fn) => within(Promise.resolve().then(() => fn(ctx)), claudeModelTimes.sourceMs, true)))
  const found = got.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  const ids = mergeClaudeIds(found, [])
  return ids.length ? { at: Date.now(), ids, discovered: true } : { at: Date.now(), ids: mergeClaudeIds([], CLAUDE_SEED), discovered: false }
}

/**
 * Claude model ids for pickers, newest first per family. Cached (10 min after a discovery, 1 min after a failure); a slow discovery is
 * waited on for `waitMs` at most, then the last list (else the seed) is answered and the discovery keeps going to fill the cache.
 * `discover: false` (the plan is off or signed out) never starts a probe.
 */
export async function claudeModelIds(ctx: Ctx, o: { discover?: boolean } = {}): Promise<{ ids: string[]; discovered: boolean }> {
  const k = keyOf(ctx)
  const hit = cache.get(k)
  const out = (e: Pick<Entry, 'ids' | 'discovered'>) => ({ ids: e.ids, discovered: e.discovered })
  const fallback = out(hit ?? { ids: mergeClaudeIds([], CLAUDE_SEED), discovered: false })
  if (o.discover === false || !sources.size) return fallback
  if (hit && Date.now() - hit.at < (hit.discovered ? claudeModelTimes.okMs : claudeModelTimes.failMs)) return fallback
  let p = inflight.get(k)
  if (!p) {
    p = discover(ctx).then((e) => { cache.set(k, e); return e }).finally(() => inflight.delete(k))
    inflight.set(k, p)
  }
  return within(p, claudeModelTimes.waitMs).then(out, () => fallback)
}

/** The CLI's supportedModels rows as full ids: an alias becomes the id its display name names ("opus" / "Opus 5.6" -> claude-opus-5-6); "default" and unparseable rows drop. */
export const idsFromCliModels = (ms: readonly { id: string; label?: string }[]): string[] =>
  ms.flatMap((m) => {
    const id = m.id.replace(/\[1m\]$/i, '')
    if (isClaudeAlias(id)) return idFromDisplay(id, m.label ?? '') ?? []
    return isClaudeId(id) ? [id] : []
  })

/** The Anthropic models endpoint, only when the server itself holds an API key (the plan's CLI never gets one). Never logs the key. */
export const anthropicModelsSource = (f: typeof fetch = fetch, key = (): string | undefined => process.env.ANTHROPIC_API_KEY): ClaudeModelSource => async () => {
  const k = key()
  if (!k) return []
  const r = await f('https://api.anthropic.com/v1/models?limit=1000', { headers: { 'x-api-key': k, 'anthropic-version': '2023-06-01' } })
  if (!r.ok) throw new Error(`models endpoint ${r.status}`)
  const j = (await r.json()) as { data?: { id?: unknown }[] }
  return (j.data ?? []).flatMap((m) => (typeof m.id === 'string' && isClaudeId(m.id) ? [m.id] : []))
}
