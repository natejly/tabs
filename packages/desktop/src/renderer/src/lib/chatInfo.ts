import { useSyncExternalStore } from 'react'
import type { PlanItem } from '@boathouse/protocol'

/** What the Details panel needs from the open chat (it computes the plan and thread). Keyed by Bot/crew id. */
export interface ChatInfo { plan?: PlanItem[]; thread?: { sessionId: string; turnStart?: number; tick: number } }
const info = new Map<string, ChatInfo>()
const subs = new Set<() => void>()
const none: ChatInfo = {}
export function setChatInfo(id: string, v: ChatInfo): void { info.set(id, v); subs.forEach((f) => f()) }
export const useChatInfo = (id: string): ChatInfo => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => info.get(id) ?? none)
