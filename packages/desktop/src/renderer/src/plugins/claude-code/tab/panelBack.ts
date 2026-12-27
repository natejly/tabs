import { stageDispatch } from '../../../lib/stage'

/** Esc in the pane beside a session goes back to its message box. A terminal, an editor, a picker or a field with text keeps its own Esc. */
export function escToComposer(tabId: string, from: HTMLElement): boolean {
  const own = document.querySelector<HTMLElement>(`[data-tab="${CSS.escape(tabId)}"]`)
  if (!own || own.contains(from) || !from.closest('.stage-item') || from.closest('.pane-empty, .xterm, .cm-editor, [data-md-editor], [role="dialog"], [role="menu"]')) return false
  if (from.matches('input, textarea') ? !!(from as HTMLInputElement).value : from.matches('select, [contenteditable]')) return false
  return focusComposer(tabId)
}

export function focusComposer(tabId: string): boolean {
  const box = document.querySelector<HTMLTextAreaElement>(`[data-tab="${CSS.escape(tabId)}"] .ct-composer textarea:not(:disabled)`)
  if (!box) return false
  stageDispatch({ t: 'focus', id: tabId })
  box.focus()
  return true
}
