import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Annotation, Compartment, EditorState, Prec, type Extension } from '@codemirror/state'
import { EditorView, keymap, placeholder as placeholderExt } from '@codemirror/view'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { runSel } from '../../plugins/docs/cm'
import { wrapOver } from '../../lib/mdShortcuts'
import { softEnter, tabKey } from '../../lib/mdLive'
import { claimsKey } from '../../lib/fieldKeyClaim'
import { mdLive } from './mdLiveView'
import type { FieldHandle, FieldProps } from './ComposerField'

const external = Annotation.define<boolean>()

/** The composer's rich-text box: one CodeMirror editor over the exact Markdown. It speaks the same value / caret / key / paste props as the plain textarea, and the same handle (value, selection, focus). */
const RichField = forwardRef<FieldHandle, Omit<FieldProps, 'rich'> & { extensions?: Extension[] }>(function RichField(p, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const props = useRef(p)
  props.current = p
  const attrs = useRef(new Compartment()).current, ph = useRef(new Compartment()).current, ro = useRef(new Compartment()).current
  const fx = useRef(new Compartment()).current // extensions plugins add to fields (lib/fieldExtensions.ts); they may arrive after the editor exists

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: props.current.value,
        extensions: [
          fx.of(props.current.extensions ?? []), // first: a plugin's Prec.highest keymap then outranks the host's own Prec.highest keys below (same precedence orders by position)
          // The app's chords (⌘1-6, ⌘I, ⌘K ...) stay the app's: only Enter, Shift+Enter and Tab are the editor's, and typing a marker over a selection wraps it.
          Prec.highest([
            keymap.of([
              // Enter reaches the editor only when the box did not send: a newline that continues lists and quotes, or closes a code fence.
              { key: 'Enter', run: (e) => runSel(e, softEnter) },
              { key: 'Shift-Enter', run: (e) => runSel(e, softEnter) },
              { key: 'Tab', run: (e) => runSel(e, (s) => tabKey(s, false)) },
              { key: 'Shift-Tab', run: (e) => runSel(e, (s) => tabKey(s, true)) },
            ]),
            EditorView.inputHandler.of((e, from, to, ins) => from !== to && /^[*_`~]$/.test(ins) && runSel(e, (s) => wrapOver({ ...s, from, to }, ins))),
          ]),
          history(), keymap.of([...historyKeymap, ...defaultKeymap]),
          EditorView.lineWrapping,
          mdLive,
          attrs.of(attrsFor(props.current)), ph.of(placeholderExt(props.current.placeholder ?? '')), ro.of(EditorView.editable.of(!props.current.disabled)),
          EditorState.transactionFilter.of((tr) => (props.current.maxLength && tr.docChanged && tr.newDoc.length > props.current.maxLength && tr.newDoc.length > tr.startState.doc.length ? [] : tr)),
          EditorView.updateListener.of((u) => {
            const head = u.state.selection.main.head
            if (u.docChanged && !u.transactions.some((t) => t.annotation(external))) props.current.onText(u.state.doc.toString(), head)
            else if (u.selectionSet) props.current.onCaret(head)
          }),
          EditorView.domEventHandlers({ focus: () => { props.current.onFocus?.(); return false } }),
        ],
      }),
    })
    view.current = v
    return () => { v.destroy(); view.current = null }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The text the owner sees follows `value` (sends clear it, edits and dictation set it); the caret stays where it was when it still fits.
  useLayoutEffect(() => {
    const v = view.current
    if (!v || v.state.doc.toString() === p.value) return
    const n = p.value.length, head = Math.min(v.state.selection.main.head, n)
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: p.value }, selection: { anchor: head }, annotations: external.of(true) })
  }, [p.value])
  useEffect(() => {
    view.current?.dispatch({ effects: [attrs.reconfigure(attrsFor(p)), ph.reconfigure(placeholderExt(p.placeholder ?? '')), ro.reconfigure(EditorView.editable.of(!p.disabled))] })
  }, [p.ariaLabel, p.ariaControls, p.ariaActivedescendant, p.placeholder, p.disabled, p.editing]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { view.current?.dispatch({ effects: fx.reconfigure(p.extensions ?? []) }) }, [p.extensions]) // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    get value() { return view.current?.state.doc.toString() ?? '' },
    set value(_v: string) { /* the text is driven by the value prop */ },
    get selectionStart() { const r = view.current?.state.selection.main; return r ? Math.min(r.anchor, r.head) : 0 },
    get selectionEnd() { const r = view.current?.state.selection.main; return r ? Math.max(r.anchor, r.head) : 0 },
    setSelectionRange(a: number, b: number) { const n = view.current?.state.doc.length ?? 0; view.current?.dispatch({ selection: { anchor: Math.min(a, n), head: Math.min(b, n) } }) },
    focus() { view.current?.focus() },
    blur() { view.current?.contentDOM.blur() },
    get offsetParent() { return host.current?.offsetParent ?? null },
  }) as FieldHandle, [])

  return <div ref={host} className="rich-field" data-rich="" onKeyDownCapture={(e) => { const v = view.current; if (v && claimsKey(v.state, e.nativeEvent)) return; props.current.onKeyDown(e) }} onPasteCapture={p.onPaste} />
})
export default RichField

function attrsFor(p: Pick<FieldProps, 'ariaLabel' | 'ariaControls' | 'ariaActivedescendant' | 'editing'>) {
  const a: Record<string, string> = { role: 'textbox', 'aria-multiline': 'true', 'aria-label': p.ariaLabel, 'data-dictate': '', spellcheck: 'true' }
  if (p.ariaControls) a['aria-controls'] = p.ariaControls
  if (p.ariaActivedescendant) a['aria-activedescendant'] = p.ariaActivedescendant
  if (p.editing) a['data-editing'] = ''
  return EditorView.contentAttributes.of(a)
}
