import { t } from '../../../../shared/i18n'

const MAX = 100

/** "Scout copy", then "Scout copy 2" and so on: a name no Bot has yet (letter case ignored). */
export function copyName(name: string, taken: Iterable<string>): string {
  const have = new Set([...taken].map((s) => s.toLowerCase()))
  const base = t('{name} copy', { name: name.slice(0, MAX - 20) })
  for (let i = 1; ; i++) { const n = i === 1 ? base : `${base} ${i}`; if (!have.has(n.toLowerCase())) return n }
}
/** The picked keys with `k` put in or taken out. */
export const toggled = <T,>(s: ReadonlySet<T>, k: T, on: boolean): Set<T> => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n }
