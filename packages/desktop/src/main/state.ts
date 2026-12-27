// Main-process view of the world, fed by the global SSE client. No electron imports.
import type { AgentStatus, MateColor, MateShape } from '@boathouse/protocol'
import type { RunTrack } from './runs'

export const lifecycle = { isQuitting: false, /** This quit starts the app again, with a new server (workspaceMain.ts `relaunchHere`). Off again when the quit is called off. */ restarting: false }

export const state = {
  halted: false,
  /** Stop all / Resume was set locally but the server never confirmed it. */
  stopFailed: false,
  /** Settings > General > Keep this Mac awake. On until the server says otherwise. */
  keepAwake: true,
  /** Settings > General > Warn before quitting: off until the server says otherwise, so ⌘Q quits at once (NM-017). */
  warnBeforeQuit: false,
  /** Settings > General > Quit shortcut: hold or press twice (default), or press twice only. */
  quitMode: 'hold' as 'hold' | 'double',
  /** Settings > Browser > Always show full URLs. Off until the server says otherwise. */
  showFullUrls: false,
  /** Settings › Notifications (`budget.ntfy`). On until the server says otherwise. */
  notify: true,
  agents: new Map<string, { name: string; status: AgentStatus; mate?: { shape: MateShape; color: MateColor } }>(),
  approvals: new Set<string>(), // pending approvalIds
  /** agentId → the turn in progress (tool name and step only). */
  runs: new Map<string, RunTrack>(),
  /** Ids of coding sessions and workers mid-turn (the `task` stream), for the keep-awake hold. */
  busyTasks: new Set<string>(),
  /** SSE connected. */
  live: false,
  /** Bot whose chat the renderer is showing, or null (other view / hidden). */
  visibleChat: null as string | null,
  /** Coding sessions whose tab is on screen (the renderer reports it). */
  viewingCode: [] as string[],
  /** Unread coding sessions (the renderer reports it): the dock badge shows it when no approval is pending. */
  unreadCode: 0,
}

const listeners = new Set<() => void>()
export const onStateChange = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const emitState = (): void => listeners.forEach((fn) => fn())
export const agentName = (id: string): string => state.agents.get(id)?.name ?? 'Bot'
