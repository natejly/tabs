import type { ReactNode } from 'react'

/** One notice above the composer. Lower `priority` shows first. */
export interface BannerItem { id: string; kind: 'error' | 'warn' | 'info'; priority: number; text: ReactNode; action?: { label: string; run(): void } }

/** Banners the owner closed, by chat: a closed banner stays closed until its id changes (a different cause is a different id). */
const closed = new Map<string, Set<string>>()
export const dismissBanner = (agentId: string, id: string): void => { closed.set(agentId, (closed.get(agentId) ?? new Set()).add(id)) }

/** What is on screen: not dismissed, most urgent first. With `expanded` false only the first shows and `more` counts the rest. */
export function bannerView(agentId: string, items: readonly BannerItem[], expanded: boolean): { shown: BannerItem[]; more: number } {
  const open = items.filter((b) => !closed.get(agentId)?.has(b.id)).sort((a, b) => a.priority - b.priority)
  return expanded ? { shown: open, more: 0 } : { shown: open.slice(0, 1), more: Math.max(0, open.length - 1) }
}
