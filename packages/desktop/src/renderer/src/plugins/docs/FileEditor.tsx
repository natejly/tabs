import type { BotFile } from '@boathouse/protocol'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, ApiError, fileErrText } from '../../api'
import { decideRemote, editSession, lineDiff, resolveConflict } from '../../lib/editing'
import { findMatches, replaceAll, step } from '../../lib/find'
import { markdownNotes } from '../../lib/uploads'
import { toLine, toPreview, type Anchor } from '../../lib/scrollSync'
import { SelectionBar } from '../../components/viewer/SelectionBar'
import { apply, type Shortcut } from '../../lib/mdShortcuts'
import { findExt, highlight, mdKeys, runSel, showFind, theme } from './cm'
import { FileBody } from './FileBody'
import { FindBar } from './FindBar'
import { docDir } from '../../lib/embeds'
import { LiveDoc, type LiveApi } from './LiveDoc'
import { Button, Segmented, Skeleton } from '../../ui'

// The rich editor (Tiptap, ProseMirror, lowlight) is its own chunk: it loads only when a note opens in place.
const InPlaceDoc = lazy(() => import('./inplace/InPlaceDoc'))

/** inplace = rich page you type in; live = click a block to edit its markdown (classic); split / source = the markdown itself. */
export type DocView = 'inplace' | 'live' | 'split' | 'source'

/**
 * Hand-editing a Bot file in one of three views over the same text: live preview (click a block to edit it), side by side (source + scroll-synced preview)
 * or source only. Typing is saved as drafts and one editing session becomes one version (see editSession); a guard keeps the Bot's newer write from being clobbered.
 */
export function FileEditor({ file, title, view, bar, agentId, onSaved, onExit, onSeen, onView, autoStart }: {
  /** A just-created empty note: the caret starts in it. */
  autoStart?: boolean
  /** The Bot "Ask about this" goes to. */
  agentId?: string
  /** The viewer header's slot: status and Done share its row. Without it they render in a bar above the editor. */
  bar?: HTMLElement | null
  /** Latest server copy (the viewer refreshes it when the Bot writes). */
  file: BotFile
  title: string
  view: DocView
  /** Switch between Edit in place and Source (the mode control in the header). */
  onView?(v: DocView): void
  onSaved(f: BotFile): void
  /** Done (side by side and source). */
  onExit(): void
  /** Version on the owner's screen, or undefined when they are no longer behind. */
  onSeen(version: number | undefined): void
}) {
  const isMd = markdownNotes(file.kind, file.name)
  const [text, setText] = useState(file.text)
  const [status, setStatus] = useState<{ k: 'saved'; v: number } | { k: 'dirty' } | { k: 'saving' } | { k: 'error'; msg: string }>({ k: 'saved', v: file.version })
  // The workbench tab shows its unsaved dot from this (components/tabKinds.tsx listens); an error also means text that is not on the server.
  useEffect(() => { window.dispatchEvent(new CustomEvent('wb:dirty', { detail: { fileId: file.id, dirty: status.k !== 'saved' } })) }, [status.k, file.id])
  useEffect(() => () => { window.dispatchEvent(new CustomEvent('wb:dirty', { detail: { fileId: file.id, dirty: false } })) }, [file.id])
  const [theirs, setTheirs] = useState<BotFile | null>(null)
  const [find, setFind] = useState<{ q: string; rep: string; showRep: boolean; idx: number; nav: number } | null>(null)
  const [liveCount, setLiveCount] = useState(0)
  const rootEl = useRef<HTMLDivElement>(null)
  const findInput = useRef<HTMLInputElement>(null)
  const liveApi = useRef<LiveApi | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const cm = useRef<EditorView | null>(null)
  const prev = useRef<HTMLDivElement>(null)
  const echo = useRef<'src' | 'prev' | null>(null) // the pane whose next scroll event is our own doing
  const base = useRef(file.version)
  const rev = useRef(file.updatedAt) // the server's updatedAt we last saw; drafts don't bump the version, so this is how another device's draft shows up
  const typedAt = useRef(0)
  const textRef = useRef(file.text)
  const fileRef = useRef(file)
  fileRef.current = file
  const cb = useRef({ onSaved, onSeen, onExit })
  cb.current = { onSaved, onSeen, onExit }

  const session = useMemo(() => editSession({
    async draft(body) {
      setStatus({ k: 'saving' })
      try {
        const f = await api.saveFile(fileRef.current.id, base.current, body, true, rev.current)
        base.current = f.version
        rev.current = f.updatedAt
        setStatus({ k: 'saved', v: f.version })
        cb.current.onSeen(undefined)
        cb.current.onSaved(f)
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          // The server moved between our load and this save: show their version rather than overwrite it.
          try {
            const f2 = await api.file(fileRef.current.id)
            if (f2.version > base.current || f2.updatedAt !== rev.current) { setTheirs(f2); cb.current.onSeen(base.current); setStatus({ k: 'error', msg: 'Not saved yet' }) } // else: already resolved (Take theirs) while this save was in flight
          } catch (e2) { setStatus({ k: 'error', msg: fileErrText(e2) }) }
        } else setStatus({ k: 'error', msg: fileErrText(e) })
        throw e // keeps the text pending for a retry, and blocks the commit
      }
    },
    async commit() {
      const f = await api.commitFile(fileRef.current.id)
      base.current = f.version
      rev.current = f.updatedAt
      setStatus({ k: 'saved', v: f.version })
      cb.current.onSaved(f)
    },
  }), [])

  /** The owner changed the text (typing, a replace). */
  const userText = (body: string) => {
    textRef.current = body
    typedAt.current = Date.now()
    setText(body)
    warned.current = false
    session.change(body)
    setStatus({ k: 'dirty' })
  }
  /** Replace the text from outside the owner's hands (the Bot's version, Take theirs). */
  const setDoc = (body: string) => {
    const v = cm.current
    textRef.current = body
    setText(body)
    if (v && v.state.doc.toString() !== body) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: body } })
  }
  /** Edit through the source editor when there is one (undo works), else straight into the text. */
  const rewrite = (body: string, from = 0, to = textRef.current.length, insert = body) => {
    const v = cm.current
    if (v) v.dispatch({ changes: { from, to, insert } })
    else userText(body)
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
    await session.end()
    if (session.dirty && !warned.current) { warned.current = true; setStatus({ k: 'error', msg: 'Not saved. Press Done again to discard your changes' }); return }
    cb.current.onExit()
  }
  const exitRef = useRef(exit)
  exitRef.current = exit

  // The session ends when the editor is closed or the file switched (unmount), on the way out of the page, and when focus leaves for good.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (session.dirty) { api.commitOnUnload(fileRef.current.id, { baseVersion: base.current, text: textRef.current, baseRev: rev.current }); e.preventDefault(); e.returnValue = '' } // ponytail: keepalive requests may land out of order; a stray draft is committed by the next session, agent write or restore
      else if (session.changed) api.commitOnUnload(fileRef.current.id)
    }
    window.addEventListener('beforeunload', onLeave)
    return () => { window.removeEventListener('beforeunload', onLeave); void session.end() }
  }, [session])
  const onBlur = () => setTimeout(() => { if (!rootEl.current?.contains(document.activeElement) || !document.hasFocus()) void session.end() }, 200)

  useEffect(() => {
    if (view === 'live' || view === 'inplace') return
    const ext: Extension[] = [
      history(), theme, highlight, EditorView.lineWrapping, findExt,
      ...(isMd ? [markdown(), mdKeys()] : []),
      EditorView.contentAttributes.of({ 'aria-label': `Edit ${title}`, 'aria-multiline': 'true' }),
      keymap.of([
        { key: 'Escape', run: () => { void exitRef.current(); return true } },
        ...defaultKeymap, ...historyKeymap,
      ]),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet && !u.docChanged) keepCaretRef.current()
        if (!u.docChanged) return
        const body = u.state.doc.toString()
        if (body === textRef.current) return // programmatic replace
        userText(body)
      }),
    ]
    const v = new EditorView({ state: EditorState.create({ doc: textRef.current, extensions: ext }), parent: host.current! })
    cm.current = v
    v.focus()
    v.scrollDOM.addEventListener('scroll', () => onSrcScrollRef.current())
    return () => { v.destroy(); cm.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  // The Bot (or anything else) wrote a newer version while this is open.
  useEffect(() => {
    if (file.version <= base.current) return
    const d = decideRemote({ serverVersion: file.version, baseVersion: base.current, dirty: session.dirty, lastTypedAt: typedAt.current, now: Date.now() })
    if (file.text === textRef.current) { base.current = file.version; rev.current = file.updatedAt; setStatus({ k: 'saved', v: file.version }) } // our own save echoing back
    else if (d === 'reload') { setDoc(file.text); base.current = file.version; rev.current = file.updatedAt; setStatus({ k: 'saved', v: file.version }) }
    else if (d === 'banner') { setTheirs(file); cb.current.onSeen(base.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.version])

  const choose = (choice: 'mine' | 'theirs') => {
    if (!theirs) return
    const r = resolveConflict(choice, textRef.current, theirs)
    base.current = r.base
    rev.current = theirs.updatedAt
    setTheirs(null)
    cb.current.onSeen(undefined)
    if (choice === 'theirs') { session.cancel(); setDoc(r.text); setStatus({ k: 'saved', v: r.base }) }
    else if (r.save) { session.change(r.text); void session.flush() } else { session.cancel(); setStatus({ k: 'saved', v: r.base }) }
  }

  // Find and replace. Source and side by side search the markdown; live preview searches what is rendered (LiveDoc) and replaces in the matching block's markdown.
  const inplace = view === 'inplace'
  const live = view === 'live' || inplace // both render the page, so find searches what is rendered
  const srcMatches = useMemo(() => (live || !find ? [] : findMatches(text, find.q)), [live, find, text])
  const count = live ? (find?.q ? liveCount : 0) : srcMatches.length
  const idx = count && find ? Math.min(find.idx, count - 1) : 0
  const lastNav = useRef(-1)
  useEffect(() => {
    const v = cm.current
    if (!v) return
    showFind(v, { ranges: srcMatches, cur: count ? idx : -1 }, !!find && find.nav !== lastNav.current)
    lastNav.current = find?.nav ?? -1
  }, [srcMatches, idx, find?.nav, view]) // eslint-disable-line react-hooks/exhaustive-deps
  const openFind = () => { setFind((f) => f ?? { q: '', rep: '', showRep: false, idx: 0, nav: 0 }); setTimeout(() => { findInput.current?.focus(); findInput.current?.select() }, 0) }
  const closeFind = () => { setFind(null); setLiveCount(0); if (cm.current) showFind(cm.current, { ranges: [], cur: -1 }, false); rootEl.current?.focus() }
  const stepFind = (d: 1 | -1) => setFind((f) => (f && count ? { ...f, idx: step(Math.min(f.idx, count - 1), d, count), nav: f.nav + 1 } : f))
  const replaceOne = () => {
    if (!find || !count) return
    if (live) return liveApi.current?.replaceCurrent(find.rep)
    const m = srcMatches[idx]!
    rewrite('', m.from, m.to, find.rep)
  }
  const replaceEvery = () => { if (find?.q) rewrite(replaceAll(textRef.current, find.q, find.rep).text) }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return
    if (e.code === 'KeyS' && !e.shiftKey) { e.preventDefault(); void session.end() } // commit: a new session starts at the next keystroke
    else if (e.code === 'KeyF' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); openFind() }
    else if (e.code === 'KeyG' && find) { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1) }
  }

  const bits = <>
    {isMd && onView && <Segmented label="Editor mode" value={inplace ? 'inplace' : view === 'source' ? 'source' : ''} options={[{ value: 'inplace', label: 'Edit in place' }, { value: 'source', label: 'Source' }]} onChange={(v) => onView(v as DocView)} />}
    <span className={`hint tnum vh-status${status.k === 'dirty' ? ' unsaved' : ''}`} role="status" aria-live="polite" title={status.k === 'error' ? status.msg : undefined}>
      {status.k === 'dirty' ? 'Unsaved' : status.k === 'saving' ? 'Saving…' : status.k === 'saved' ? 'Saved' : status.msg}
    </span>
  </>
  const diff = useMemo(() => (theirs ? lineDiff(theirs.text, text) : []), [theirs, text])
  // The selection toolbar formats through whichever editor holds the selection: the live page's blocks, or the source editor.
  const format = isMd && !inplace ? (n: Shortcut) => { if (live) liveApi.current?.format(n); else if (cm.current) runSel(cm.current, (s) => apply(n, s)) } : undefined
  return (
    <div className="file-editor" ref={rootEl} tabIndex={-1} onKeyDown={onKeyDown} onBlur={onBlur}>
      {bar ? createPortal(bits, bar) : <div className="editor-bar row gap"><span className="grow" />{bits}</div>}
      {find && (
        <FindBar q={find.q} onQ={(q) => setFind({ ...find, q, idx: 0, nav: find.nav + 1 })} rep={find.rep} onRep={(rep) => setFind({ ...find, rep })} showRep={find.showRep} onShowRep={(showRep) => setFind({ ...find, showRep })}
          count={count} idx={idx} onStep={stepFind} onClose={closeFind} onReplace={replaceOne} onReplaceAll={replaceEvery} input={findInput} />
      )}
      {theirs && (
        <div className="editor-conflict" role="alert">
          <div className="row gap">
            <strong className="grow">Updated by agent. Review its version</strong>
            <Button type="button" onClick={() => choose('mine')} size="sm">Keep mine</Button>
            <Button type="button" onClick={() => choose('theirs')} variant="primary" size="sm">Reload</Button>
          </div>
          <pre className="diff-pre editor-diff" aria-label="Their version compared with yours">
            {diff.map((l, i) => <span key={i} className={`diff d-${l.op}`}>{l.op === 'add' ? '+ ' : l.op === 'del' ? '- ' : '  '}{l.text}{'\n'}</span>)}
          </pre>
          <span className="hint">- is the Bot's version, + is yours.</span>
        </div>
      )}
      {!inplace && <SelectionBar root={rootEl} agentId={agentId} format={format} />}
      {inplace ? (
        <div className="lp-scroll">
          <Suspense fallback={<div className="ip-loading viewer-doc" aria-busy="true"><Skeleton lines={5} /></div>}>
            <InPlaceDoc autoStart={autoStart} agentId={agentId} embeds={{ agentId: file.agentId, ownerKind: file.ownerKind === 'crew' ? 'crew' : undefined, dir: docDir(file) }} text={text} onText={userText} find={find ? { q: find.q, idx, nav: find.nav } : undefined} api={liveApi} onCount={setLiveCount} onEsc={() => void session.end()} />
          </Suspense>
        </div>
      ) : live ? (
        <div className="lp-scroll">
          <LiveDoc autoStart={autoStart} embeds={{ agentId: file.agentId, ownerKind: file.ownerKind === 'crew' ? 'crew' : undefined, dir: docDir(file) }} text={text} onText={userText} find={find ? { q: find.q, idx, nav: find.nav } : undefined} api={liveApi} onCount={setLiveCount} onEsc={() => void session.end()} />
        </div>
      ) : (
        <div className={`editor-panes${view === 'split' ? ' split' : ''}`}>
          <div className="editor-src" ref={host} />
          {view === 'split' && <div className="editor-prev" aria-label="Preview" ref={prev} onScroll={onPrevScroll}><FileBody text={text} markdown={isMd} embeds={isMd ? { agentId: file.agentId, ownerKind: file.ownerKind === 'crew' ? 'crew' : undefined, dir: docDir(file) } : undefined} /></div>}
        </div>
      )}
    </div>
  )
}
