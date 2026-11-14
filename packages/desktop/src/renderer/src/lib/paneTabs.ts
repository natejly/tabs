/** Bot-panel tabs. Meetings and Subagents appear only while that work is active; Computer only when the Bot has a computer; Context only in Dev mode. Coding work is a card in the chat, not a tab. */
export const PANE_TABS = ['Details', 'Meetings', 'Subagents', 'Library', 'Computer', 'Context'] as const
export type PaneTab = (typeof PANE_TABS)[number]

export function paneTabs(f: { dev: boolean; meeting: boolean; subagents: boolean; computer: boolean; crew?: boolean }): PaneTab[] {
  if (f.crew) return ['Details', 'Library']
  const show = { Meetings: f.meeting, Subagents: f.subagents, Computer: f.computer, Context: f.dev }
  return PANE_TABS.filter((t) => {
    if (t === 'Meetings' || t === 'Subagents' || t === 'Computer' || t === 'Context') return show[t]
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

/** A Bot's computer exists once its box is created; 'absent' and 'unavailable' mean there is nothing to show yet. */
export const boxExists = (state?: string): boolean => state === 'running' || state === 'stopped'
