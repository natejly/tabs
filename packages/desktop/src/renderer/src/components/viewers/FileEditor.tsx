import type { BotFile } from '@boathouse/protocol'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { autosave, decideRemote, lineDiff, resolveConflict } from '../../lib/editing'
import { toLine, toPreview, type Anchor } from '../../lib/scrollSync'
import { FileBody } from './FileBody'

// Everything draws from the app's CSS tokens, so light and dark follow the theme with no second palette.
const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--bg)', fontSize: '13px' },
  '.cm-content': { fontFamily: 'var(--mono)', padding: 'var(--s-3) 0', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 var(--s-3)' },
  '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '-2px' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--accent-soft)' },
  '.cm-scroller': { overflow: 'auto', lineHeight: '1.55' },
})
const highlight = syntaxHighlighting(HighlightStyle.define([
  { tag: t.heading, color: 'var(--accent)', fontWeight: '600' },
  { tag: [t.strong], fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: 'var(--info)' },
  { tag: [t.monospace, t.quote], color: 'var(--ok)' },
  { tag: [t.processingInstruction, t.contentSeparator, t.list], color: 'var(--text-3)' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
]))

/** Hand-editing a Bot file: CodeMirror 6 (markdown highlighting for .md), live preview, autosave, and a guard against clobbering when the Bot writes meanwhile. */
export function FileEditor({ file, title, onSaved, onExit, onSeen }: {
  /** Latest server copy (the viewer refreshes it when the Bot writes). */
  file: BotFile
  title: string
  onSaved(f: BotFile): void
  onExit(): void
  /** Version on the owner's screen, or undefined when they are no longer behind. */
  onSeen(version: number | undefined): void
}) {
  const isMd = file.kind === 'md'
  const [text, setText] = useState(file.text)
  const [status, setStatus] = useState<{ k: 'saved'; v: number } | { k: 'dirty' } | { k: 'saving' } | { k: 'error'; msg: string }>({ k: 'saved', v: file.version })
  const [theirs, setTheirs] = useState<BotFile | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const cm = useRef<EditorView | null>(null)
  const prev = useRef<HTMLDivElement>(null)
  const echo = useRef<'src' | 'prev' | null>(null) // the pane whose next scroll event is our own doing
  const base = useRef(file.version)
  const typedAt = useRef(0)
  const textRef = useRef(file.text)
  const fileRef = useRef(file)
  fileRef.current = file
  const cb = useRef({ onSaved, onSeen, onExit })
  cb.current = { onSaved, onSeen, onExit }

  const saver = useMemo(() => autosave(async (body) => {
    setStatus({ k: 'saving' })
    try {
      const f = await api.saveFile(fileRef.current.id, base.current, body)
      base.current = f.version
      setStatus({ k: 'saved', v: f.version })
      cb.current.onSeen(undefined)
      cb.current.onSaved(f)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // The server moved between our load and this save: show their version rather than overwrite it.
        try {
          const f2 = await api.file(fileRef.current.id)
          if (f2.version > base.current) { setTheirs(f2); cb.current.onSeen(base.current); setStatus({ k: 'error', msg: 'Not saved yet' }) } // else: already resolved (Take theirs) while this save was in flight
        } catch (e2) { setStatus({ k: 'error', msg: errText(e2) }) }
      } else setStatus({ k: 'error', msg: errText(e) })
    }
  }), [])

  const setDoc = (body: string) => {
    const v = cm.current
    textRef.current = body
    setText(body)
    if (v && v.state.doc.toString() !== body) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: body } })
  }
  // Split-view sync (markdown): rendered top-level blocks carry data-line; interpolate between them, in both directions.
  const anchors = (): Anchor[] => {
    const p = prev.current, v = cm.current
    if (!p || !v) return []
    const base = p.getBoundingClientRect().top - p.scrollTop
    const a: Anchor[] = [...p.querySelectorAll<HTMLElement>('.md > [data-line]')].map((e) => ({ line: Number(e.dataset.line), top: e.getBoundingClientRect().top - base }))
    return [{ line: 1, top: 0 }, ...a.filter((x) => x.line > 1), { line: v.state.doc.lines + 1, top: p.scrollHeight }]
  }
  const setScroll = (el: HTMLElement, y: number, who: 'src' | 'prev') => {
    const before = el.scrollTop
    el.scrollTop = y
    if (el.scrollTop === before) return
    echo.current = who
    requestAnimationFrame(() => { echo.current = null }) // scroll events fire before the next frame's rAF
  }
  const srcLine = (v: EditorView) => {
    const b = v.lineBlockAtHeight(Math.max(0, v.scrollDOM.scrollTop - v.documentPadding.top))
    return v.state.doc.lineAt(b.from).number + Math.min(1, Math.max(0, (v.scrollDOM.scrollTop - v.documentPadding.top - b.top) / b.height))
  }
  const onSrcScroll = () => {
    const v = cm.current, p = prev.current
    if (!isMd || !v || !p) return
    if (echo.current === 'src') return
    setScroll(p, toPreview(anchors(), srcLine(v)), 'prev')
  }
  const onPrevScroll = () => {
    const v = cm.current, p = prev.current
    if (!isMd || !v || !p) return
    if (echo.current === 'prev') return
    const l = toLine(anchors(), p.scrollTop), n = Math.min(v.state.doc.lines, Math.floor(l))
    const b = v.lineBlockAt(v.state.doc.line(n).from)
    setScroll(v.scrollDOM, b.top + (l - n) * b.height + v.documentPadding.top, 'src')
  }
  const keepCaret = () => {
    const v = cm.current, p = prev.current
    if (!isMd || !v || !p) return
    const y = toPreview(anchors(), v.state.doc.lineAt(v.state.selection.main.head).number)
    if (y < p.scrollTop || y > p.scrollTop + p.clientHeight - 48) setScroll(p, y - p.clientHeight / 3, 'prev')
  }
  useEffect(keepCaret, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const onSrcScrollRef = useRef(onSrcScroll)
  onSrcScrollRef.current = onSrcScroll
  const keepCaretRef = useRef(keepCaret)
  keepCaretRef.current = keepCaret
  const warned = useRef(false)
  // Leaving flushes first. If that save fails (or the Bot's version is in the way) stay put once, so typed text is not lost silently.
  const exit = async () => {
    await saver.flush()
    if (saver.dirty && !warned.current) { warned.current = true; setStatus({ k: 'error', msg: 'Not saved. Press Done again to discard your changes' }); return }
    cb.current.onExit()
  }
  const exitRef = useRef(exit)
  exitRef.current = exit

  useEffect(() => {
    const ext: Extension[] = [
      history(), theme, highlight, EditorView.lineWrapping,
      ...(isMd ? [markdown()] : []),
      EditorView.contentAttributes.of({ 'aria-label': `Edit ${title}`, 'aria-multiline': 'true' }),
      keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => { void saver.flush(); return true } },
        { key: 'Escape', run: () => { void exitRef.current(); return true } },
        ...defaultKeymap, ...historyKeymap,
      ]),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet && !u.docChanged) keepCaretRef.current()
        if (!u.docChanged) return
        const body = u.state.doc.toString()
        if (body === textRef.current) return // programmatic replace
        textRef.current = body
        typedAt.current = Date.now()
        setText(body)
        warned.current = false
        saver.change(body)
        setStatus({ k: 'dirty' })
      }),
    ]
    const v = new EditorView({ state: EditorState.create({ doc: textRef.current, extensions: ext }), parent: host.current! })
    cm.current = v
    v.focus()
    v.scrollDOM.addEventListener('scroll', () => onSrcScrollRef.current())
    const onLeave = (e: BeforeUnloadEvent) => { if (saver.dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', onLeave)
    return () => { window.removeEventListener('beforeunload', onLeave); void saver.flush(); v.destroy(); cm.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The Bot (or anything else) wrote a newer version while this is open.
  useEffect(() => {
    if (file.version <= base.current) return
    const d = decideRemote({ serverVersion: file.version, baseVersion: base.current, dirty: saver.dirty, lastTypedAt: typedAt.current, now: Date.now() })
    if (d === 'reload') { setDoc(file.text); base.current = file.version; setStatus({ k: 'saved', v: file.version }) }
    else if (d === 'banner') { setTheirs(file); cb.current.onSeen(base.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.version])

  const choose = (choice: 'mine' | 'theirs') => {
    if (!theirs) return
    const r = resolveConflict(choice, textRef.current, theirs)
    base.current = r.base
    setTheirs(null)
    cb.current.onSeen(undefined)
    if (choice === 'theirs') { saver.cancel(); setDoc(r.text); setStatus({ k: 'saved', v: r.base }) }
    else if (r.save) { saver.change(r.text); void saver.flush() } else { saver.cancel(); setStatus({ k: 'saved', v: r.base }) }
  }

  const diff = useMemo(() => (theirs ? lineDiff(theirs.text, text) : []), [theirs, text])
  return (
    <div className="file-editor">
      <div className="editor-bar row gap">
        <span className="grow" />
        <span className={`hint tnum${status.k === 'dirty' ? ' unsaved' : ''}`} role="status" aria-live="polite">
          {status.k === 'dirty' ? 'Unsaved' : status.k === 'saving' ? 'Saving…' : status.k === 'saved' ? `Saved · v${status.v}` : status.msg}
        </span>
        <button type="button" className="btn sm" onClick={() => void exit()}>Done</button>
      </div>
      {theirs && (
        <div className="editor-conflict" role="alert">
          <div className="row gap">
            <strong className="grow">The Bot changed this file. Review its version</strong>
            <button type="button" className="btn sm" onClick={() => choose('mine')}>Keep mine</button>
            <button type="button" className="btn sm primary" onClick={() => choose('theirs')}>Take the bot's</button>
          </div>
          <pre className="diff-pre editor-diff" aria-label="Their version compared with yours">
            {diff.map((l, i) => <span key={i} className={`diff d-${l.op}`}>{l.op === 'add' ? '+ ' : l.op === 'del' ? '- ' : '  '}{l.text}{'\n'}</span>)}
          </pre>
          <span className="hint">- is the Bot's version, + is yours.</span>
        </div>
      )}
      <div className="editor-panes split">
        <div className="editor-src" ref={host} />
        <div className="editor-prev" aria-label="Preview" ref={prev} onScroll={onPrevScroll}><FileBody text={text} markdown={isMd} /></div>
      </div>
    </div>
  )
}
