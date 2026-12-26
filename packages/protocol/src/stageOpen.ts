/** An agent asks the owner's app to show something as a tab beside the chat (SSE channel `stageopen`). Transient: a window that is not open misses it. Already checked on the server against what that agent may read. */
export interface StageOpen {
  agentId: string
  /** The Stage tab kind and ref (renderer lib/stage.ts StageItem); only STAGE_OPEN_KINDS are opened. */
  kind: StageOpenKind
  ref: string
  title: string
  /** The viewer payload of a file or canvas tab. */
  item?: { type: 'canvas' | 'file'; id: string; title: string; version?: number }
}
export const STAGE_OPEN_KINDS = ['canvas', 'file', 'code', 'codeview', 'pane'] as const
export type StageOpenKind = (typeof STAGE_OPEN_KINDS)[number]
/** The panels an agent may open (renderer lib/stage.ts PANEL_NAMES, less the ones that are only the owner's). */
export const STAGE_OPEN_PANELS = ['Library', 'Computer', 'Sessions', 'Details'] as const
