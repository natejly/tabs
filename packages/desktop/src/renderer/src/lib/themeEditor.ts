import { useSyncExternalStore } from 'react'

/** Which custom theme the side editor shows: a theme id, 'new', or null (closed). Lives outside React so ⌘⌥⇧T can open it before Settings has mounted. */
let open: string | null = null
const subs = new Set<() => void>()
export function openThemeEditor(id: string | null): void { open = id; subs.forEach((f) => f()) }
export const useThemeEditor = (): string | null => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => open)
