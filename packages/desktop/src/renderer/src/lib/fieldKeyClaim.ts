// Generic hook: a field extension can claim a key press before the host's own key handler sees it (the host handler runs in the capture phase, ahead of CodeMirror's keymap).
// Example: a plugin showing inline text claims Escape while it shows, so the host does not interrupt a running turn instead.
import { Facet, type EditorState } from '@codemirror/state'

export interface ClaimKeyEvent { key: string; code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }

export const keyClaim = Facet.define<(e: ClaimKeyEvent) => boolean>()

/** True when an extension in this editor claims the key: the host skips its own handling and lets the editor's keymap run. A throwing claim counts as no claim. */
export function claimsKey(state: EditorState, e: ClaimKeyEvent): boolean {
  for (const f of state.facet(keyClaim)) { try { if (f(e)) return true } catch { /* no claim */ } }
  return false
}
