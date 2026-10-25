import type { EntryBody } from '@boathouse/protocol'

export const REVEAL_MS = 10_000
export const KIND_LABELS = { password: 'Password', api_key: 'API key', card: 'Card', other: 'Other' } as const
export type SecretKind = keyof typeof KIND_LABELS

export interface SecretRow {
  id: string; name: string; kind: SecretKind; hint: string; tools: string[]; sites: string[]; note: string
  useWithoutAsking: boolean; touchid: boolean; agents: string[]; lastUsedAt?: number
}
export interface VaultTool { name: string; plugin: string; site: boolean }
/** What the add/edit dialog sends. `value` is omitted when editing without replacing it. */
export interface SecretBody { name: string; kind: SecretKind; value?: string; tools: string[]; sites: string[]; note: string; useWithoutAsking: boolean; touchid: boolean }

/** "api.github.com, *.example.com" -> clean hostnames (no scheme or path), deduped. */
export function parseSites(raw: string): string[] {
  const out = raw.split(/[\s,]+/).map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '')).filter(Boolean)
  return [...new Set(out)]
}

export const approvalOf = (a: Extract<EntryBody, { kind: 'approval' }>) => ({
  touchid: a.strength === 'touchid',
  /** A Touch ID card never offers "Always allow"; neither does any vault card (the server ignores it). */
  canAlways: !a.vault && a.strength !== 'touchid' && a.surface !== 'outbound',
  request: a.vault?.request,
})

/** Clear a secret typed into an approval only after Save succeeds. */
export const keptSecret = (ok: boolean, value: string): string => (ok ? '' : value)
export const SECRET_SAVE_FAILED = "Couldn't save that. Try again."

/** Badge text for the list row. */
export const askBadge = (s: Pick<SecretRow, 'kind' | 'touchid' | 'useWithoutAsking'>): 'touchid' | 'free' | 'ask' =>
  s.kind === 'card' || s.touchid ? 'touchid' : s.useWithoutAsking ? 'free' : 'ask'

/** Value shown for a few seconds, then gone. `set` is called with the value and later with null. Returns cancel. */
export function showFor(set: (v: string | null) => void, value: string, ms = REVEAL_MS, timer = setTimeout): () => void {
  set(value)
  const t = timer(() => set(null), ms)
  return () => { clearTimeout(t); set(null) }
}
