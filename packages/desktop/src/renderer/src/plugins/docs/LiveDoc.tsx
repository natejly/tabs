import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type MouseEvent } from 'react'
import { setImgWidth } from '../../lib/embeds'
import { findMatches, replaceAt } from '../../lib/find'
import { caretFor, splitBlocks } from '../../lib/mdBlocks'
import { apply, type Shortcut } from '../../lib/mdShortcuts'
import { Markdown } from '../../components/Markdown'
import { ImgResizeCtx, type Embeds } from '../../components/MdEmbed'
import { blockTheme, highlight, mdKeys, runSel } from './cm'

interface Act { from: number; to: number; caret: number }
export interface LiveFind { q: string; idx: number; nav: number }
export interface LiveApi { /** Apply a format to the selection: inside the block being edited, or on the rendered text selected in a block. */ format(n: Shortcut): void
  /** Replace the current rendered match in the markdown source (matched by its place within its block). */ replaceCurrent(r: string): void }

/** Is there no room above (up) or below (down) the caret in this editor, so the arrow should move to the neighbouring block? */
function atEdge(v: EditorView, down: boolean): boolean {
  const s = v.state.selection.main
  if (!s.empty) return false
  const at = (p: number) => v.coordsAtPos(p)
  const a = at(s.head), b = at(down ? v.state.doc.length : 0)
  return !a || !b || (down ? b.bottom - a.bottom < 2 : a.top - b.top < 2)
}

/** A rendered block's markdown in a small CodeMirror. Mounted once per edit; edits flow out through onChange. */
function BlockEditor({ value, caret, onChange, onNav, onEnd, onEsc, onBlur }: {
  value: string; caret: number
  onChange(v: string): void; onNav(down: boolean): void; onEnd(): void; onEsc(): void; onBlur(): void
}) {
  const host = useRef<HTMLDivElement>(null)
  const cb = useRef({ onChange, onNav, onEnd, onEsc, onBlur })
  cb.current = { onChange, onNav, onEnd, onEsc, onBlur }
  useEffect(() => {
    const nav = (down: boolean) => (v: EditorView) => (atEdge(v, down) ? (cb.current.onNav(down), true) : false)
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        selection: { anchor: Math.min(caret, value.length) },
        extensions: [
          history(), blockTheme, highlight, EditorView.lineWrapping, markdown(),
          EditorView.contentAttributes.of({ 'aria-label': 'Edit block', 'aria-multiline': 'true' }),
          mdKeys([
            { key: 'ArrowUp', run: nav(false) },
            { key: 'ArrowDown', run: nav(true) },
            { key: 'Escape', run: () => (cb.current.onEsc(), true) },
            {
              key: 'Enter',
              run: (view) => {
                const s = view.state, last = s.doc.line(s.doc.lines).text
                const inFence = (s.doc.toString().match(/^\s*(```|~~~)/gm) ?? []).length % 2 === 1
                if (!s.selection.main.empty || s.selection.main.head !== s.doc.length || inFence || !s.doc.length || last.includes('|') || /^\s*(?:[-*+]|\d+[.)])\s/.test(last)) return false
                cb.current.onEnd()
                return true
              },
            },
          ]),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((u) => { if (u.docChanged) cb.current.onChange(u.state.doc.toString()) }),
          EditorView.domEventHandlers({ blur: () => { cb.current.onBlur(); return false } }),
        ],
      }),
    })
    v.focus()
    return () => v.destroy()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mounted once per edit: later value changes come from this editor itself
  }, [])
  return <div ref={host} className="lp-edit" />
}

type HL = { set(k: string, v: unknown): void; delete(k: string): void }
const hl = (): HL | undefined => (globalThis as unknown as { CSS?: { highlights?: HL } }).CSS?.highlights
const HighlightCtor = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight

/**
 * Live preview: the document renders fully; clicking a top-level block swaps just that block for an editor on its markdown.
 * The text lives in the parent (`text`), and every edit is spliced into it and reported through `onText`.
 */
export function LiveDoc({ text, onText, find, api, onCount, onEsc, embeds, autoStart }: {
  /** An empty note opens straight into its first block, caret in it (a just-created note). */
  autoStart?: boolean
  text: string; onText(t: string): void; embeds?: Embeds
  find?: LiveFind; api?: MutableRefObject<LiveApi | null>; onCount?(n: number): void
  /** Esc in a block: the owner is done for now. */
  onEsc?(): void
}) {
  const [act, setAct] = useState<Act | null>(null)
  const actRef = useRef<Act | null>(null)
  const cur = useRef(text)
  const root = useRef<HTMLDivElement>(null)
  const pressing = useRef(false)
  const show = (a: Act | null) => { actRef.current = a; setAct(a) }
  const emit = (t: string) => { cur.current = t; onText(t) }
  const rz = useRef<(img: HTMLImageElement, w: number) => void>(() => {})
  rz.current = (img, w) => { // a dragged image: write `|w` into its block's markdown, through the same onText as typing
    const blk = img.closest<HTMLElement>('.lp-block')
    if (!blk) return
    const from = Number(blk.dataset.from), to = Number(blk.dataset.to)
    emit(cur.current.slice(0, from) + setImgWidth(cur.current.slice(from, to), [...blk.querySelectorAll('img')].indexOf(img), w) + cur.current.slice(to))
  }
  const resize = useCallback((img: HTMLImageElement, w: number) => rz.current(img, w), [])
  // The text changed under us (the Bot wrote, Take theirs, replace all): block ranges are stale.
  useEffect(() => { if (text !== cur.current) { cur.current = text; show(null) } }, [text])

  const items = useMemo(() => {
    const view = (bs: { from: number; to: number }[], at: number) => bs.map((b) => ({ from: b.from + at, to: b.to + at, edit: false }))
    if (!act) return view(splitBlocks(text), 0)
    return [...view(splitBlocks(text.slice(0, act.from)), 0), { from: act.from, to: act.to, edit: true }, ...view(splitBlocks(text.slice(act.to)), act.to)]
  }, [text, act])

  const start = (b: { from: number; to: number }, caret: number) => show({ from: b.from, to: b.to, caret })
  useEffect(() => { if (autoStart && !text.trim()) start({ from: 0, to: 0 }, 0) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, on open
  const exit = () => {
    const a = actRef.current
    if (!a) return
    const t = cur.current
    if (a.from === a.to) { // a new block left empty: take its blank lines back out
      const rest = t.slice(a.to).replace(/^\n+/, '')
      const nt = (rest ? t.slice(0, a.from) : t.slice(0, a.from).replace(/\n{2}$/, '')) + rest
      if (nt !== t) emit(nt)
    }
    show(null)
  }
  const blur = () => setTimeout(() => { if (!pressing.current && !root.current?.contains(document.activeElement)) exit() }, 0)
  const change = (v: string) => {
    const a = actRef.current!
    const t = cur.current.slice(0, a.from) + v + cur.current.slice(a.to)
    actRef.current = { ...a, to: a.from + v.length }
    emit(t) // setAct is not needed per key: the editor owns the block; the range is kept in the ref and read when blocks change
    setAct(actRef.current)
  }
  const go = (down: boolean) => {
    const a = actRef.current!, t = cur.current
    if (down) { const n = splitBlocks(t.slice(a.to))[0]; if (n) start({ from: n.from + a.to, to: n.to + a.to }, 0) }
    else { const p = splitBlocks(t.slice(0, a.from)).at(-1); if (p) start(p, p.to - p.from) }
  }
  const newBlock = () => {
    const a = actRef.current!, t = cur.current
    const rest = t.slice(a.to), sep = /^\s*/.exec(rest)![0].length
    const at = rest.length > sep ? a.to + sep : a.to + 2
    emit(rest.length > sep ? t.slice(0, at) + '\n\n' + t.slice(at) : t.slice(0, a.to) + '\n\n')
    show({ from: at, to: at, caret: 0 })
  }

  const press = (b: { from: number; to: number }) => (e: MouseEvent<HTMLElement>) => {
    const el = e.target as HTMLElement
    if (el.closest('a, button, input, summary, .codeblock-head') || (window.getSelection()?.isCollapsed === false)) return
    const pos = (document as { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null }).caretPositionFromPoint?.(e.clientX, e.clientY)
      ?? (() => { const r = document.caretRangeFromPoint?.(e.clientX, e.clientY); return r ? { offsetNode: r.startContainer, offset: r.startOffset } : null })()
    const src = text.slice(b.from, b.to)
    let caret = src.length
    if (pos && e.currentTarget.contains(pos.offsetNode)) {
      const r = document.createRange()
      r.setStart(e.currentTarget, 0)
      r.setEnd(pos.offsetNode, pos.offset)
      const total = e.currentTarget.textContent?.length || 1
      caret = caretFor(src, pos.offsetNode.nodeType === 3 ? (pos.offsetNode as Text).data : '', pos.offset, r.toString().length / total)
    }
    start(b, caret)
  }

  // Find: highlight the rendered matches (CSS Custom Highlight API) and report the count; navigation scrolls to the current one.
  const lastNav = useRef(-1)
  const ranges = (): Range[] => {
    const out: Range[] = [], q = find?.q.toLowerCase()
    if (!root.current || !q) return out
    const w = document.createTreeWalker(root.current, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      const s = n.data.toLowerCase()
      for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + q.length)) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + q.length); out.push(r) }
    }
    return out
  }
  useEffect(() => {
    const h = hl(), rs = ranges()
    onCount?.(rs.length)
    if (h && HighlightCtor) {
      h.delete('lp-find'); h.delete('lp-find-cur')
      if (rs.length) { h.set('lp-find', new HighlightCtor(...rs)); const c = rs[Math.min(find!.idx, rs.length - 1)]; if (c) h.set('lp-find-cur', new HighlightCtor(c)) }
    }
    if (find && find.nav !== lastNav.current) {
      lastNav.current = find.nav
      rs[Math.min(find.idx, rs.length - 1)]?.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, act, find?.q, find?.idx, find?.nav])
  useEffect(() => () => { hl()?.delete('lp-find'); hl()?.delete('lp-find-cur') }, [])
  useEffect(() => {
    if (!api) return
    api.current = {
      format(n) {
        const ed = root.current?.querySelector<HTMLElement>('.lp-block.editing .cm-editor')
        const v = ed && EditorView.findFromDOM(ed)
        const sel = window.getSelection()
        if (v && sel?.anchorNode && ed.contains(sel.anchorNode)) { runSel(v, (s) => apply(n, s)); v.focus(); return }
        // Rendered text: find it in its block's markdown and edit there; when the two do not line up (already bold, a link) leave it be.
        const blk = (sel?.anchorNode instanceof Element ? sel.anchorNode : sel?.anchorNode?.parentElement)?.closest<HTMLElement>('.lp-block:not(.editing)')
        const picked = sel?.toString()
        if (!blk || !picked) return
        const from = Number(blk.dataset.from), to = Number(blk.dataset.to)
        const src = cur.current.slice(from, to), i = src.indexOf(picked)
        if (i < 0) return
        const r = apply(n, { text: src, from: i, to: i + picked.length })
        sel?.removeAllRanges()
        emit(cur.current.slice(0, from) + r.text + cur.current.slice(to))
      },
      replaceCurrent(r) {
        const rs = ranges(), c = rs[Math.min(find?.idx ?? 0, rs.length - 1)]
        const blk = c?.startContainer.parentElement?.closest<HTMLElement>('.lp-block')
        if (!c || !blk || !find) return
        const from = Number(blk.dataset.from), to = Number(blk.dataset.to)
        const k = rs.filter((x) => x.startContainer.parentElement?.closest('.lp-block') === blk && x.compareBoundaryPoints(Range.START_TO_START, c) < 0).length
        const ms = findMatches(cur.current.slice(from, to), find.q)
        const m = ms[Math.min(k, ms.length - 1)]
        if (!m) return
        show(null)
        emit(replaceAt(cur.current, { from: from + m.from, to: from + m.to }, r))
      },
    }
    return () => { api.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  })

  return (
    <div ref={root} className="lp viewer-doc" data-md-editor tabIndex={0} onMouseDown={(e) => { if ((e.target as HTMLElement).closest('.lp-block')) { pressing.current = true; window.addEventListener('mouseup', () => { pressing.current = false }, { once: true }) } }}>
      {items.map((b, i) => b.edit
        ? <div key={`e${b.from}`} className="lp-block editing" data-from={b.from} data-to={b.to}>
            <BlockEditor value={text.slice(b.from, b.to)} caret={act!.caret} onChange={change} onNav={go} onEnd={newBlock} onEsc={() => { exit(); onEsc?.() }} onBlur={blur} />
          </div>
        : <div key={`v${i}`} className="lp-block" data-from={b.from} data-to={b.to} onClick={press(b)}><ImgResizeCtx.Provider value={resize}><Markdown text={text.slice(b.from, b.to)} embeds={embeds} /></ImgResizeCtx.Provider></div>)}
      {!items.length && <button type="button" className="hint lp-empty" onClick={() => start({ from: 0, to: 0 }, 0)}>Click to start writing</button>}
      <div className="lp-fill" onClick={() => { const l = items.at(-1); if (l) start(l, l.to - l.from) }} />
    </div>
  )
}
