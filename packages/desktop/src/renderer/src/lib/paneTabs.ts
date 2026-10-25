/** Bot-panel tabs. Meetings, Subagents, and Coding appear only while that work is active. */
export const PANE_TABS = ['Details', 'Meetings', 'Subagents', 'Coding', 'Library', 'Computer', 'Context'] as const
export type PaneTab = (typeof PANE_TABS)[number]

const TWEAKER_ONLY = new Set<PaneTab>(['Computer'])

export function paneTabs(f: { dev: boolean; meeting: boolean; subagents: boolean; coding: boolean; crew?: boolean }): PaneTab[] {
  if (f.crew) return ['Details']
  const show = { Meetings: f.meeting, Subagents: f.subagents, Coding: f.coding }
  return PANE_TABS.filter((t) => {
    if (!f.dev && TWEAKER_ONLY.has(t)) return false
    if (t === 'Meetings' || t === 'Subagents' || t === 'Coding') return show[t]
    return true
  })
}

/** Keep the open tab when it is still listed. Otherwise Details, so the pane width does not change. */
export function shownPaneTab(current: string, tabs: readonly PaneTab[]): PaneTab {
  return (tabs as readonly string[]).includes(current) ? (current as PaneTab) : 'Details'
}

export function codingActive(rows: { open: boolean; status: string | null }[]): boolean {
  return rows.some((r) => r.open || r.status === 'Running' || r.status === 'Waiting')
}

export function subagentsRunning(tasks: { agentId: string; kind: string; status: string }[], agentId: string): boolean {
  return tasks.some((t) => t.agentId === agentId && t.kind === 'subagent' && t.status === 'running')
}
