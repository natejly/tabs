import type { BotFile } from '@boathouse/protocol'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { useFieldExtensions } from '../../lib/fieldExtensions'
import { EditorView, keymap } from '@codemirror/view'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, ApiError, fileErrText } from '../../api'
import { decideRemote, editSession, lineDiff, resolveConflict } from '../../lib/editing'
import { findMatches, replaceAll, step } from '../../lib/find'
import { markdownNotes } from '../../lib/uploads'
import { SelectionBar } from '../../components/viewer/SelectionBar'
import { apply, type Shortcut } from '../../lib/mdShortcuts'
import { findExt, highlight, mdKeys, runSel, showFind, theme } from './cm'
import { FindBar } from './FindBar'
import { docDir } from '../../lib/embeds'
import type { LiveApi } from './inplace/InPlaceDoc'
import { Button, Skeleton } from '../../ui'
import { t } from '../../../../shared/i18n'

// The rich editor (Tiptap, ProseMirror, lowlight) is its own chunk: it loads only when a note opens in place.
const InPlaceDoc = lazy(() => import('./inplace/InPlaceDoc'))

/** Preview = the rich page you type in (inplace); source = the markdown itself. */
export type DocView = 'inplace' | 'source'

/**
 * Hand-editing a Bot file in one of two views over the same text: the rich preview you type in, or the markdown source. Typing is saved as drafts and one editing session becomes one version (see editSession); a guard keeps the Bot's newer write from being clobbered.
 */
export function FileEditor({ file, title, view, bar, agentId, onSaved, onExit, onSeen, autoStart }: {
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
  onSaved(f: BotFile): void
  /** Esc in the source editor. */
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

  const fx = useFieldExtensions({ surface: isMd ? 'markdown' : 'code', kind: 'cm', path: file.name, agentId: agentId ?? file.agentId })
  const fxSlot = useRef(new Compartment()).current // plugin-added extensions; reconfigured when they arrive late
  const fxRef = useRef(fx.cm)
  fxRef.current = fx.cm
  useEffect(() => { cm.current?.dispatch({ effects: fxSlot.reconfigure(fx.cm) }) }, [fx.cm, view]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (view === 'inplace') return
    const ext: Extension[] = [
      fxSlot.of(fxRef.current), // first: a plugin's Prec.highest keymap then outranks the host's own Prec.highest keys below (same precedence orders by position)
      history(), theme, highlight, EditorView.lineWrapping, findExt,
      ...(isMd ? [markdown(), mdKeys()] : []),
      EditorView.contentAttributes.of({ 'aria-label': `Edit ${title}`, 'aria-multiline': 'true' }),
      keymap.of([
        { key: 'Escape', run: () => { void exitRef.current(); return true } },
        ...defaultKeymap, ...historyKeymap,
      ]),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return
        const body = u.state.doc.toString()
        if (body === textRef.current) return // programmatic replace
        userText(body)
      }),
    ]
    const v = new EditorView({ state: EditorState.create({ doc: textRef.current, extensions: ext }), parent: host.current! })
    cm.current = v
    v.focus()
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

  // Find and replace. Source searches the markdown; the preview searches what is rendered and replaces in the page.
  const inplace = view === 'inplace'
  const srcMatches = useMemo(() => (inplace || !find ? [] : findMatches(text, find.q)), [inplace, find, text])
  const count = inplace ? (find?.q ? liveCount : 0) : srcMatches.length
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
    if (inplace) return liveApi.current?.replaceCurrent(find.rep)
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
    <span className={`hint tnum vh-status${status.k === 'dirty' ? ' unsaved' : ''}`} role="status" aria-live="polite" title={status.k === 'error' ? status.msg : undefined}>
      {status.k === 'dirty' ? t('Unsaved') : status.k === 'saving' ? t('Saving…') : status.k === 'saved' ? t('Saved') : status.msg}
    </span>
  </>
  const diff = useMemo(() => (theirs ? lineDiff(theirs.text, text) : []), [theirs, text])
  // The preview has its own bubble toolbar; the source editor formats through the selection bar.
  const format = isMd && !inplace ? (n: Shortcut) => { if (cm.current) runSel(cm.current, (s) => apply(n, s)) } : undefined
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
            <strong className="grow">{t('Updated by agent. Review its version')}</strong>
            <Button type="button" onClick={() => choose('mine')} size="sm">{t('Keep mine')}</Button>
            <Button type="button" onClick={() => choose('theirs')} variant="primary" size="sm">{t('Reload')}</Button>
          </div>
          <pre className="diff-pre editor-diff" aria-label={t('Their version compared with yours')}>
            {diff.map((l, i) => <span key={i} className={`diff d-${l.op}`}>{l.op === 'add' ? '+ ' : l.op === 'del' ? '- ' : '  '}{l.text}{'\n'}</span>)}
          </pre>
          <span className="hint">{t('- is the Bot\'s version, + is yours.')}</span>
        </div>
      )}
      {!inplace && <SelectionBar root={rootEl} agentId={agentId} format={format} />}
      {inplace ? (
        <div className="lp-scroll">
          <Suspense fallback={<div className="ip-loading viewer-doc" aria-busy="true"><Skeleton lines={5} /></div>}>
            <InPlaceDoc autoStart={autoStart} agentId={agentId} embeds={{ agentId: file.agentId, ownerKind: file.ownerKind === 'crew' ? 'crew' : undefined, dir: docDir(file) }} text={text} onText={userText} find={find ? { q: find.q, idx, nav: find.nav } : undefined} api={liveApi} onCount={setLiveCount} onEsc={() => void session.end()} />
          </Suspense>
        </div>
      ) : (
        <div className="editor-panes">
          <div className="editor-src" ref={host} />
        </div>
      )}
    </div>
  )
}
