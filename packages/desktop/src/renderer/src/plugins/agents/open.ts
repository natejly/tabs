import type { Agent } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'

/** The Bot copy or file dialog on screen: opened from the Bot's right-click menu and from New Bot. */
export type BotFileDialog = { kind: 'duplicate' | 'export'; agent: Agent } | { kind: 'import'; file: File }

let now: BotFileDialog | null = null
const listeners = new Set<() => void>()
export function openBotFile(d: BotFileDialog | null): void { now = d; for (const l of listeners) l() }
export const useBotFile = (): BotFileDialog | null => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => now)
