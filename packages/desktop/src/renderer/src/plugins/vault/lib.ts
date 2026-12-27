export const REVEAL_MS = 10_000
export const KIND_LABELS = { password: 'Password', api_key: 'API key', login: 'Login', card: 'Card', contact: 'Contact', other: 'Other' } as const
export type SecretKind = keyof typeof KIND_LABELS

/** Fields of the structured kinds, in form order. `secret` fields get a password-type input. Mirrors FIELDS in the server's vault store. */
export const KIND_FIELDS: Partial<Record<SecretKind, { key: string; label: string; secret?: boolean }[]>> = {
  login: [{ key: 'username', label: 'Username' }, { key: 'password', label: 'Password', secret: true }, { key: 'url', label: 'Website' }],
  card: [{ key: 'number', label: 'Card number', secret: true }, { key: 'name', label: 'Name on card' }, { key: 'expiry', label: 'Expiry (MM/YY)' }, { key: 'cvc', label: 'CVC', secret: true }],
  contact: [{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'address', label: 'Address' }],
}
/** Drop empty inputs; null when nothing was typed. */
export const fieldsBody = (v: Record<string, string>): Record<string, string> | null => {
  const o = Object.fromEntries(Object.entries(v).filter(([, x]) => x))
  return Object.keys(o).length ? o : null
}

export interface SecretRow {
  id: string; name: string; kind: SecretKind; hint: string; source?: 'local' | 'op'; ref?: string; provider?: string; fields?: string[]; tools: string[]; sites: string[]; note: string
  useWithoutAsking: boolean; touchid: boolean; agents: string[]; lastUsedAt?: number
}
export interface VaultTool { name: string; plugin: string; site: boolean }
/** What the add/edit dialog sends. `value` is omitted when editing without replacing it. */
export interface SecretBody { name: string; kind: SecretKind; value?: string; fields?: Record<string, string>; source?: 'op'; ref?: string; provider?: string; tools: string[]; sites: string[]; note: string; useWithoutAsking: boolean; touchid: boolean }

/** "api.github.com, *.example.com" -> clean hostnames (no scheme or path), deduped. */
export function parseSites(raw: string): string[] {
  const out = raw.split(/[\s,]+/).map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '')).filter(Boolean)
  return [...new Set(out)]
}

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

/** One Access log row from GET /api/vault/log. Names only, never values. */
export interface LogRow { id: string; ts: number; kind: string; agentName?: string; name?: string; tool?: string; host?: string; field?: string; authorizedBy?: string; count?: number }
const LOG_VERB: Record<string, string> = { vault_use: 'used', vault_save: 'saved', vault_import: 'imported', vault_delete: 'deleted', vault_reveal: 'revealed', vault_touchid_enroll: 'set up Touch ID' }
/** "Used github (password) with vault_fill on github.com" */
export function logLine(r: LogRow): string {
  const what = r.name ? ` ${r.name}${r.field ? ` (${r.field})` : ''}` : r.count ? ` ${r.count} login${r.count === 1 ? '' : 's'}` : ''
  return `${LOG_VERB[r.kind] ?? r.kind.replace('vault_', '')}${what}${r.tool ? ` with ${r.tool}` : ''}${r.host ? ` on ${r.host}` : ''}`.replace(/^./, (c) => c.toUpperCase())
}

/** What POST /api/vault/import/preview found in a password manager's CSV. Sites, names and counts only, never a password. */
export interface CsvPreview { logins: { i: number; site: string; name: string; hint: string; common?: true }[]; duplicates: number; changed: string[]; skipped: number; room: number; guessed?: true }
/** What starts ticked: everything new when it fits, except passwords that are a plain word (saving one hides that word in chats). Nothing when it does not fit: the owner picks. */
export const firstPicks = (p: CsvPreview): Set<number> => new Set(p.logins.length > p.room ? [] : p.logins.filter((l) => !l.common).map((l) => l.i))
