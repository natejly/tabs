// Live Markdown for the rich composer: the text stays exact Markdown (so the agent gets what was typed); decorations draw it styled and hide the markers until the caret enters the styled text.
import { syntaxTree } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState, StateField, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { createRoot, type Root } from 'react-dom/client'
import { Combobox } from '../../ui/Select'
import { withLang } from '../../lib/mdLive'
import { LANGUAGES, normalizeLang } from '../../plugins/docs/inplace/languages'
import { lowlight } from '../../plugins/docs/inplace/lowlight'
import { t } from '../../../../shared/i18n'

const PLAIN = 'text'
const LANG_OPTIONS = [{ value: PLAIN, get label() { return t('Plain text') } }, ...LANGUAGES.map((l) => ({ value: l.id, label: l.label }))]

class Bullet extends WidgetType {
  eq() { return true }
  toDOM() { const s = document.createElement('span'); s.className = 'ml-bullet'; s.textContent = '•'; return s }
}
class Check extends WidgetType {
  constructor(readonly on: boolean, readonly at: number) { super() }
  eq(o: Check) { return o.on === this.on && o.at === this.at }
  toDOM(view: EditorView) {
    const i = document.createElement('input')
    i.type = 'checkbox'; i.checked = this.on; i.className = 'ml-check'; i.tabIndex = -1; i.setAttribute('aria-label', 'Task')
    i.onmousedown = (e) => e.preventDefault()
    i.onclick = () => view.dispatch({ changes: { from: this.at + 1, to: this.at + 2, insert: this.on ? ' ' : 'x' } })
    return i
  }
  ignoreEvent() { return true }
}
/** The code-block language picker: the shared Combobox, rewriting the opening fence line. */
class LangPick extends WidgetType {
  private root: Root | null = null
  constructor(readonly lang: string, readonly raw: string, readonly from: number, readonly to: number) { super() }
  eq(o: LangPick) { return o.lang === this.lang && o.raw === this.raw && o.from === this.from && o.to === this.to }
  toDOM(view: EditorView) {
    const d = document.createElement('span')
    d.className = 'ml-lang'
    const options = LANG_OPTIONS.some((o) => o.value === this.lang) ? LANG_OPTIONS : [...LANG_OPTIONS, { value: this.lang, label: this.raw }] // an unknown language stays selectable as written
    this.root = createRoot(d)
    this.root.render(<Combobox label={t('Code language')} className="ml-lang-pick" value={this.lang} options={options} onChange={(v) => view.dispatch({ changes: { from: this.from, to: this.to, insert: withLang(view.state.sliceDoc(this.from, this.to), v) } })} />)
    return d
  }
  destroy() { const r = this.root; this.root = null; if (r) queueMicrotask(() => r.unmount()) }
  ignoreEvent() { return true }
}

type HNode = { type: string; value?: string; properties?: { className?: string[] }; children?: HNode[] }
/** Highlight spans of `code` (starting at document offset `base`) as mark decorations. */
function highlight(code: string, lang: string, base: number, out: Range<Decoration>[]): void {
  if (!lang || !lowlight.registered(lang)) return
  let root: { children: HNode[] }
  try { root = lowlight.highlight(lang, code) as unknown as { children: HNode[] } } catch { return }
  let at = base
  const walk = (n: HNode): void => {
    if (n.type === 'text') { at += (n.value ?? '').length; return }
    const from = at
    for (const c of n.children ?? []) walk(c)
    const cls = n.properties?.className?.join(' ')
    if (cls && at > from) out.push(Decoration.mark({ class: cls }).range(from, at))
  }
  for (const c of root.children) walk(c)
}

const mark = (cls: string) => Decoration.mark({ class: cls })
const line = (cls: string) => Decoration.line({ class: cls })
const HIDE = Decoration.replace({})

interface Built { all: DecorationSet; hidden: DecorationSet }
/** Every decoration for the document; `selection` decides which markers stay visible. */
export function build(state: EditorState): Built {
  const out: Range<Decoration>[] = [], hide: Range<Decoration>[] = []
  const doc = state.doc, sel = state.selection.ranges
  const touch = (a: number, b: number) => sel.some((r) => r.from <= b && r.to >= a)
  const lineTouch = (pos: number) => { const l = doc.lineAt(pos); return touch(l.from, l.to) }
  const hid = (a: number, b: number) => { if (b > a) { const r = HIDE.range(a, b); out.push(r); hide.push(r) } }
  const lines = (a: number, b: number, cls: string) => { for (let n = doc.lineAt(a).number; n <= doc.lineAt(b).number; n++) out.push(line(cls).range(doc.line(n).from)) }
  syntaxTree(state).iterate({
    enter(n) {
      const name = n.name
      if (/^ATXHeading[1-6]$/.test(name)) lines(n.from, n.to, `ml-h ml-h${name.slice(10)}`)
      else if (name === 'HeaderMark' && n.node.parent?.name.startsWith('ATXHeading')) { if (lineTouch(n.from)) out.push(mark('ml-dim').range(n.from, n.to)); else hid(n.from, Math.min(n.to + 1, doc.lineAt(n.from).to)) }
      else if (name === 'Blockquote') lines(n.from, n.to, 'ml-quote')
      else if (name === 'QuoteMark') { if (lineTouch(n.from)) out.push(mark('ml-dim').range(n.from, n.to)); else hid(n.from, Math.min(n.to + (state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0), doc.lineAt(n.from).to)) }
      else if (name === 'ListMark') {
        const task = /^ \[[ xX]\]/.test(state.sliceDoc(n.to, n.to + 4))
        if (lineTouch(n.from)) out.push(mark('ml-dim').range(n.from, n.to))
        else if (task) hid(n.from, n.to + 1)
        else if (n.node.parent?.parent?.name === 'BulletList') out.push(Decoration.replace({ widget: new Bullet() }).range(n.from, n.to))
        else out.push(mark('ml-num').range(n.from, n.to))
      }
      else if (name === 'TaskMarker') { if (lineTouch(n.from)) out.push(mark('ml-dim').range(n.from, n.to)); else { const w = Decoration.replace({ widget: new Check(/[xX]/.test(state.sliceDoc(n.from + 1, n.from + 2)), n.from) }); out.push(w.range(n.from, n.to)); hide.push(w.range(n.from, n.to)) } }
      else if (name === 'HorizontalRule') lines(n.from, n.to, lineTouch(n.from) ? 'ml-hr ml-hr-edit' : 'ml-hr')
      else if (name === 'StrongEmphasis') out.push(mark('ml-b').range(n.from, n.to))
      else if (name === 'Emphasis') out.push(mark('ml-i').range(n.from, n.to))
      else if (name === 'Strikethrough') out.push(mark('ml-s').range(n.from, n.to))
      else if (name === 'InlineCode') out.push(mark('ml-icode').range(n.from, n.to))
      else if (name === 'Link') out.push(mark('ml-link').range(n.from, n.to))
      else if (name === 'EmphasisMark' || name === 'StrikethroughMark' || (name === 'CodeMark' && n.node.parent?.name === 'InlineCode')) { const p = n.node.parent!; if (touch(p.from, p.to)) out.push(mark('ml-dim').range(n.from, n.to)); else hid(n.from, n.to) }
      else if ((name === 'LinkMark' || name === 'URL' || name === 'LinkTitle') && n.node.parent?.name === 'Link') { const p = n.node.parent; if (touch(p.from, p.to)) out.push(mark('ml-dim').range(n.from, n.to)); else hid(n.from, n.to) }
      else if (name === 'FencedCode') {
        const first = doc.lineAt(n.from), info = n.node.getChild('CodeInfo'), text = n.node.getChild('CodeText')
        lines(n.from, n.to, 'ml-fence')
        out.push(line('ml-fence-first').range(first.from), line('ml-fence-last').range(doc.lineAt(n.to).from))
        for (const m of n.node.getChildren('CodeMark')) out.push(mark('ml-dim').range(m.from, m.to))
        const raw = info ? state.sliceDoc(info.from, info.to).trim() : ''
        const lang = normalizeLang(raw)
        if (info) out.push(mark('ml-dim').range(info.from, info.to))
        if (text) highlight(state.sliceDoc(text.from, text.to), lang, text.from, out)
        if (touch(n.from, n.to)) out.push(Decoration.widget({ widget: new LangPick(lang || PLAIN, raw, first.from, first.to), side: 1 }).range(first.to))
        return false
      }
    },
  })
  return { all: Decoration.set(out, true), hidden: Decoration.set(hide, true) }
}

const field = StateField.define<Built>({
  create: (s) => build(s),
  update: (v, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? build(tr.state) : v),
  provide: (f) => [EditorView.decorations.from(f, (v) => v.all), EditorView.atomicRanges.of((view) => view.state.field(f).hidden)],
})

const theme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'transparent', fontSize: 'var(--prompt-fs, 15px)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--prompt-font, inherit)', lineHeight: 'calc(var(--prompt-fs, 15px) + 9px)', overflow: 'auto', maxHeight: '180px' },
  '.cm-content': { padding: '4px 6px', minHeight: '28px', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'var(--text-3)', whiteSpace: 'nowrap' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--accent-soft)' },
  '.ml-dim': { color: 'var(--text-3)' },
  '.ml-b': { fontWeight: '700' }, '.ml-i': { fontStyle: 'italic' }, '.ml-s': { textDecoration: 'line-through' },
  '.ml-icode': { fontFamily: 'var(--mono)', fontSize: '0.92em', background: 'var(--bg-3, var(--hover))', borderRadius: '4px', padding: '0 2px' },
  '.ml-link': { color: 'var(--info, var(--accent))', textDecoration: 'underline' },
  '.ml-h': { fontWeight: '650' },
  '.ml-h1': { fontSize: '1.45em' }, '.ml-h2': { fontSize: '1.3em' }, '.ml-h3': { fontSize: '1.15em' },
  '.ml-quote': { borderLeft: '3px solid var(--border)', paddingLeft: '8px !important', color: 'var(--text-2)' },
  '.ml-bullet': { display: 'inline-block', width: '1.2em', color: 'var(--text-2)' },
  '.ml-num': { color: 'var(--text-2)' },
  '.ml-check': { margin: '0 6px 0 0', verticalAlign: 'middle' },
  '.ml-hr:not(.ml-hr-edit)': { color: 'transparent', borderBottom: '1px solid var(--border)', lineHeight: '0.6em' },
  '.ml-fence': { fontFamily: 'var(--mono)', fontSize: '0.92em', background: 'var(--bg-3, var(--hover))', padding: '0 8px !important' },
  '.ml-fence-first': { borderTopLeftRadius: '8px', borderTopRightRadius: '8px', paddingTop: '2px !important' },
  '.ml-fence-last': { borderBottomLeftRadius: '8px', borderBottomRightRadius: '8px', paddingBottom: '2px !important' },
  '.ml-lang': { float: 'right', fontFamily: 'var(--font, inherit)' },
  '.hljs-comment, .hljs-quote': { color: 'var(--hl-comment)' },
  '.hljs-keyword, .hljs-selector-tag, .hljs-type': { color: 'var(--hl-kw)' },
  '.hljs-string, .hljs-regexp, .hljs-addition': { color: 'var(--hl-str)' },
  '.hljs-number, .hljs-literal, .hljs-attr, .hljs-attribute': { color: 'var(--hl-num)' },
  '.hljs-title, .hljs-section': { color: 'var(--hl-title)' },
  '.hljs-built_in, .hljs-variable, .hljs-params': { color: 'var(--hl-builtin)' },
})

/** Markdown parsing (GFM: strikethrough, tasks), the live decorations and their theme. Keys and history are the field's job. */
export const mdLive: Extension = [markdown({ base: markdownLanguage }), field, theme]
