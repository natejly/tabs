// The ghost as CodeMirror state: a field holding {pos, text} and the widgets that draw it. No DOM at import time, so it loads in node tests.
import { Annotation, StateEffect, StateField, Transaction } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { Ghost } from './engine'

export const setGhost = StateEffect.define<Ghost | null>()
/** Marks a transaction the ghost itself made (accept), so the field does not clear it as a context change. */
export const accepted = Annotation.define<boolean>()

/** True when the document changed and no changing transaction carries a user event: CodeMirror tags typing, paste, delete, undo and drop, so an untagged change came from code. */
export function programmatic(trs: readonly Transaction[]): boolean {
  const changing = trs.filter((tr) => tr.docChanged)
  return changing.length > 0 && changing.every((tr) => tr.annotation(Transaction.userEvent) === undefined)
}

class GhostWidget extends WidgetType {
  constructor(readonly lines: string[], readonly block: boolean) { super() }
  eq(o: GhostWidget) { return o.block === this.block && o.lines.join('\n') === this.lines.join('\n') }
  toDOM(view?: EditorView) {
    const el = document.createElement(this.block ? 'div' : 'span')
    el.className = this.block ? 'ig-ghost ig-ghost-block' : 'ig-ghost'
    el.setAttribute('aria-hidden', 'true')
    // A block widget sits outside `.cm-line`, so it gets none of the line's horizontal padding: copy the host theme's value (docs editor: var(--s-3); composer: 0) so line 2 starts where line 1 does.
    if (this.block && view) {
      const line = view.contentDOM.querySelector('.cm-line')
      if (line) { const s = getComputedStyle(line); el.style.paddingLeft = s.paddingLeft; el.style.paddingRight = s.paddingRight }
    }
    // Plain text only: a `<b>` in a suggestion is drawn as the characters it is.
    if (this.block) for (const l of this.lines) { const d = document.createElement('div'); d.textContent = l || '​'; el.appendChild(d) }
    else el.textContent = this.lines[0] ?? ''
    return el
  }
  ignoreEvent() { return true }
}

/** The ghost, or null. Any document or selection change clears it unless the same transaction sets it (accept, trim). */
export const ghostField = StateField.define<Ghost | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setGhost)) return e.value
    return tr.docChanged || tr.selection ? null : v
  },
  // First line: an inline widget right after the caret.
  provide: (f) => EditorView.decorations.from(f, (g): DecorationSet => {
    const first = g?.text.split('\n')[0]
    return g && first ? Decoration.set([Decoration.widget({ widget: new GhostWidget([first], false), side: 1 }).range(g.pos)]) : Decoration.none
  }),
})

/** The other lines: one block widget after the caret's line, so the caret line's top and every line above never move. */
export const blockWidgets = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(_v, tr) {
    const g = tr.state.field(ghostField)
    const lines = g?.text.split('\n') ?? []
    if (!g || lines.length < 2) return Decoration.none
    return Decoration.set([Decoration.widget({ widget: new GhostWidget(lines.slice(1), true), block: true, side: 1 }).range(tr.state.doc.lineAt(g.pos).to)])
  },
  provide: (f) => EditorView.decorations.from(f),
})
