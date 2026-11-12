/** Bot-panel tabs. Meetings and Subagents appear only while that work is active. Coding work is a card in the chat, not a tab. */
export const PANE_TABS = ['Details', 'Meetings', 'Subagents', 'Library', 'Computer', 'Context'] as const
export type PaneTab = (typeof PANE_TABS)[number]

export function paneTabs(f: { dev: boolean; meeting: boolean; subagents: boolean; crew?: boolean }): PaneTab[] {
  if (f.crew) return ['Details']
  const show = { Meetings: f.meeting, Subagents: f.subagents }
  return PANE_TABS.filter((t) => {
    if (t === 'Meetings' || t === 'Subagents') return show[t]
    return true
  })
}

/** Keep the open tab when it is still listed. Otherwise Details, so the pane width does not change. */
export function shownPaneTab(current: string, tabs: readonly PaneTab[]): PaneTab {
  return (tabs as readonly string[]).includes(current) ? (current as PaneTab) : 'Details'
}

export function subagentsRunning(tasks: { agentId: string; kind: string; status: string }[], agentId: string): boolean {
  return tasks.some((t) => t.agentId === agentId && t.kind === 'subagent' && t.status === 'running')
}
