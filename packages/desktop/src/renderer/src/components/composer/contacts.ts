import { harvestContacts } from '../../lib/composer'

// Recent correspondents learned from cards and drafts the app has already seen (no extra requests). Newest last.
const pool = new Map<string, string>()
export function rememberContacts(items: unknown[]): void {
  for (const a of harvestContacts(items)) { pool.delete(a.toLowerCase()); pool.set(a.toLowerCase(), a) }
  while (pool.size > 300) pool.delete(pool.keys().next().value as string)
}
/** Newest first. */
export const contactPool = (): string[] => [...pool.values()].reverse()
