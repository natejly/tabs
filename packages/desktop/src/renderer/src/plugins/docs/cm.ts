// CodeMirror pieces shared by the document editors (source, side by side, live-preview blocks).
import { insertNewlineAndIndent } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Prec, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import type { Range } from '../../lib/find'
import { apply, enter, indent, shortcutFor, wrapOver, type Sel } from '../../lib/mdShortcuts'

// Everything draws from the app's CSS tokens, so light and dark follow the theme with no second palette.
export const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--bg)', fontSize: '13px' },
  '.cm-content': { fontFamily: 'var(--mono)', padding: 'var(--s-3) 0', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 var(--s-3)' },
  '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '-2px' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--accent-soft)' },
  '.cm-scroller': { overflow: 'auto', lineHeight: '1.55' },
  ...findTheme(),
})
/** A live-preview block: reads like the page around it (same font and size), no frame. */
export const blockTheme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'transparent', fontSize: 'inherit' },
  '.cm-content': { fontFamily: 'inherit', fontSize: 'inherit', padding: '2px 0', caretColor: 'var(--accent)' }, // the page's own type, not a monospace source block
  '.cm-line': { padding: '0' },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--accent-soft)' },
  '.cm-scroller': { overflow: 'visible', lineHeight: '1.55', fontFamily: 'inherit' }, // CodeMirror's base theme sets monospace on the scroller, which .cm-content's inherit would otherwise pick up
  ...findTheme(),
})
function findTheme() {
  return { '.cm-find': { backgroundColor: 'color-mix(in srgb, var(--warn, #e0a800) 35%, transparent)', borderRadius: 'var(--radius-sm)' }, '.cm-find-cur': { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' } }
}
export const highlight = syntaxHighlighting(HighlightStyle.define([
  { tag: t.heading, color: 'var(--accent)', fontWeight: '600' },
  { tag: [t.strong], fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: 'var(--info)' },
  { tag: [t.monospace, t.quote], color: 'var(--ok)' },
  { tag: [t.processingInstruction, t.contentSeparator, t.list], color: 'var(--text-3)' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.regexp, t.special(t.string)], color: 'var(--syn-string)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
]))

/** Run a pure text transform on the main selection; returns false (default key behaviour) when it does not apply. */
export function runSel(view: EditorView, fn: (s: Sel) => Sel | null): boolean {
  const m = view.state.selection.main, text = view.state.doc.toString()
  const r = fn({ text, from: m.from, to: m.to })
  if (!r) return false
  let a = 0
  while (a < text.length && a < r.text.length && text[a] === r.text[a]) a++
  let b = 0
  while (b < text.length - a && b < r.text.length - a && text[text.length - 1 - b] === r.text[r.text.length - 1 - b]) b++
  view.dispatch({ changes: { from: a, to: text.length - b, insert: r.text.slice(a, r.text.length - b) }, selection: { anchor: r.from, head: r.to }, scrollIntoView: true, userEvent: 'input.format' })
  return true
}

/** Markdown shortcuts. Shortcuts match on `code`; Tab and Enter act on list items only (else the editor's own behaviour). */
export function mdKeys(extra: readonly { key: string; run(v: EditorView): boolean }[] = []): Extension {
  return Prec.highest([
    EditorView.domEventHandlers({
      keydown(e, view) {
        const n = shortcutFor(e)
        if (!n) return false
        e.preventDefault()
        return runSel(view, (s) => apply(n, s)) || true
      },
    }),
    keymap.of([
      ...extra,
      { key: 'Enter', run: (v) => runSel(v, enter) },
      { key: 'Shift-Enter', run: insertNewlineAndIndent },
      { key: 'Tab', run: (v) => runSel(v, (s) => indent(s, false)) },
      { key: 'Shift-Tab', run: (v) => runSel(v, (s) => indent(s, true)) },
    ]),
    EditorView.inputHandler.of((v, from, to, ins) => from !== to && /^[*_`]$/.test(ins) && runSel(v, (s) => wrapOver({ ...s, from, to }, ins))),
  ])
}

/** Find highlights: every match, and a stronger one for the current. `scroll` brings the current into view. */
export interface FindState { ranges: Range[]; cur: number }
export const setFind = StateEffect.define<FindState>()
const findField = StateField.define<FindState>({
  create: () => ({ ranges: [], cur: -1 }),
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setFind)) return e.value; return v },
  provide: (f) => EditorView.decorations.from(f, (v) => Decoration.set(v.ranges.map((r, i) => Decoration.mark({ class: i === v.cur ? 'cm-find cm-find-cur' : 'cm-find' }).range(r.from, r.to)))),
})
export const findExt: Extension = findField
export function showFind(view: EditorView, f: FindState, scroll: boolean): void {
  const r = f.ranges[f.cur]
  const n = view.state.doc.length
  view.dispatch({ effects: [setFind.of({ ranges: f.ranges.filter((x) => x.to <= n), cur: f.cur }), ...(scroll && r && r.from <= n ? [EditorView.scrollIntoView(r.from, { y: 'center' })] : [])] })
}
