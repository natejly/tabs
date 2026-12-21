/** A right-click menu as plain data, so the main process can show it as a real OS menu (T3 does the same). Pure: both processes and the tests load it. */
export interface NativeItem { sep?: true; label?: string; disabled?: boolean; checked?: boolean; sub?: NativeItem[] }
export interface MenuLike { label: string; disabled?: boolean; checked?: boolean; sub?: unknown[]; node?: unknown; onSelect?: () => void }

/** The data for a menu, or null when an entry draws its own content (a node), which only the in-page menu can show. Same shape, same order: a click comes back as an index path. */
export function toNative(items: readonly unknown[]): NativeItem[] | null {
  const out: NativeItem[] = []
  for (const e of items) {
    if (e === 'sep') { out.push({ sep: true }); continue }
    const m = e as MenuLike
    if (m.node !== undefined) return null
    if (m.sub) { const sub = toNative(m.sub); if (!sub) return null; out.push({ label: m.label, ...(m.disabled ? { disabled: true } : {}), sub }); continue }
    out.push({ label: m.label, ...(m.disabled ? { disabled: true } : {}), ...(m.checked !== undefined ? { checked: m.checked } : {}) })
  }
  return out
}
/** The entry an index path (from the OS menu) points at. */
export function entryAt<T>(items: readonly unknown[], path: readonly number[]): T | undefined {
  let cur: unknown = items[path[0] ?? -1]
  for (const i of path.slice(1)) cur = (cur as { sub?: unknown[] } | undefined)?.sub?.[i]
  return cur as T | undefined
}
