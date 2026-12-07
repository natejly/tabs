/** Focus is inside a document editor (CodeMirror or the live-preview document): the app's global Cmd shortcuts must stay out of its way. */
const EDITOR = '.cm-editor, [data-md-editor]'
export const inEditor = (e: { target: EventTarget | null }): boolean => !!(e.target as { closest?(s: string): unknown } | null)?.closest?.(EDITOR)

/** Cmd+, and Cmd+1-9 are the app's even inside an editor: no editor binds them, except CodeMirror's markdown keys (lib/mdShortcuts.ts), where Cmd+1-6 are headings. */
const passes = (e: { key: string; target: EventTarget | null }): boolean =>
  e.key === ',' || (/^[1-9]$/.test(e.key) && !((e.target as { closest?(s: string): unknown } | null)?.closest?.('.cm-editor') && e.key <= '6'))

/** The key of a plain Cmd/Ctrl shortcut (no Alt or Shift) that the app may act on, or null: not pressed, or typed inside an editor that keeps it (bold, italic, link, find...). */
export function appKey(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: EventTarget | null }, mac: boolean): string | null {
  return (mac ? e.metaKey : e.ctrlKey) && !(mac ? e.ctrlKey : e.metaKey) && !e.altKey && !e.shiftKey && (!inEditor(e) || passes(e)) ? e.key : null // never with the other platform's modifier (Ctrl+Cmd on a Mac is not Cmd)
}
