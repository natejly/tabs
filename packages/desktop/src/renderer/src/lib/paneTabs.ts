/** Bot-panel tabs. Meetings and Subagents appear only while that work is active; Coding while a session is live or was recent. */
export const PANE_TABS = ['Details', 'Meetings', 'Subagents', 'Library', 'Coding', 'Computer', 'Context'] as const
export type PaneTab = (typeof PANE_TABS)[number]

export function paneTabs(f: { dev: boolean; meeting: boolean; subagents: boolean; coding: boolean; crew?: boolean }): PaneTab[] {
  if (f.crew) return ['Details']
  const show = { Meetings: f.meeting, Subagents: f.subagents, Coding: f.coding }
  return PANE_TABS.filter((t) => {
    if (t === 'Meetings' || t === 'Subagents' || t === 'Coding') return show[t]
    return true
  })
}

/** Keep the open tab when it is still listed. Otherwise Details, so the pane width does not change. */
export function shownPaneTab(current: string, tabs: readonly PaneTab[]): PaneTab {
  return (tabs as readonly string[]).includes(current) ? (current as PaneTab) : 'Details'
}

const CODING_RECENT_MS = 7 * 86_400_000

/** A live session, one a restart cut that Resume can continue, or one active in the last week: a Bot that never coded, or not lately, keeps the quiet pane. */
export function codingActive(rows: { open: boolean; status: string | null; at: number; interrupted?: boolean }[], now = Date.now()): boolean {
  return rows.some((r) => r.open || r.interrupted || r.status === 'Running' || r.status === 'Waiting' || now - r.at < CODING_RECENT_MS)
}

export function subagentsRunning(tasks: { agentId: string; kind: string; status: string }[], agentId: string): boolean {
  return tasks.some((t) => t.agentId === agentId && t.kind === 'subagent' && t.status === 'running')
}
