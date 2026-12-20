import { clipboard } from 'electron'
import { SEARCH_ENGINES } from '@boathouse/protocol'
import { parseSuggestions, suggestUrl } from '../shared/searchSuggest'

/**
 * The address bar's two main-process helpers (registered in ipc.ts, so only the app's own windows can call them): search suggestions, asked here so no page sees the
 * request and no cookies go with it, and the clipboard text for Paste and go. The renderer asks for suggestions only when Settings > Search suggestions is on.
 */
export async function omniboxSuggest(engine: unknown, query: unknown): Promise<string[]> {
  const id = SEARCH_ENGINES.find((x) => x.id === engine)?.id
  const q = typeof query === 'string' ? query.trim().slice(0, 200) : ''
  const url = id && q ? suggestUrl(id, q) : null
  if (!url) return []
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1500), credentials: 'omit', headers: { accept: 'application/json' } })
    return r.ok ? parseSuggestions(await r.json()) : []
  } catch { return [] }
}
export const omniboxClipboardText = async (): Promise<string> => (await clipboard.readText()).slice(0, 8192)
