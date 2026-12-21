import type { BotFile } from '@boathouse/protocol'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fieldInput, fieldKeyDown, useAttachControllers, useFieldExtensions } from '../../lib/fieldExtensions'
import { createPortal } from 'react-dom'
import { api, ApiError, fileErrText } from '../../api'
import { loadHighlight } from '../../components/Markdown'
import { CONFLICT_MSG, clearDrafts, editState, findDraft, langOf, lineRange, putDraft } from '../../lib/fileReview'
import { AskChange } from './AskChange'
import { MergeDiff } from './ReviewChanges'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

type Range = { from: number; to: number }
const store = (): Storage | undefined => { try { return window.localStorage } catch { return undefined } }

/** The highlighter, once its chunk has loaded (plain text until then, and for huge text). */
function useHighlighted(name: string, text: string): ReactNode {
  const [hl, setHl] = useState<typeof import('../../lib/highlight') | null>(null)
  useEffect(() => { void loadHighlight().then(setHl).catch(() => {}) }, [])
  const lang = langOf(name)
  return useMemo(() => (hl && lang && text.length < 20_000 ? hl.highlightCode(lang, text) : null) ?? text, [hl, lang, text])
}

const gutterOf = (text: string, typing = false): string => Array.from({ length: Math.max(1, (typing ? text : text.replace(/\n$/, '')).split('\n').length) }, (_, i) => i + 1).join('\n')

/** Read-only source: highlighted, with a line gutter. Selecting lines offers "Ask <Bot> to change this". */
export function CodeView({ file, agentId }: { file: BotFile; agentId?: string }) {
  const code = useRef<HTMLElement>(null)
  const [range, setRange] = useState<Range | null>(null)
  const body = useHighlighted(file.name, file.text)
  useEffect(() => {
    const change = () => {
      const s = window.getSelection(), el = code.current
      if (!s || !el || s.isCollapsed || s.rangeCount === 0 || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return setRange(null)
      const at = (node: Node, off: number) => { const r = document.createRange(); r.selectNodeContents(el); r.setEnd(node, off); return r.toString().length }
      const r = s.getRangeAt(0)
      setRange(lineRange(file.text, at(r.startContainer, r.startOffset), at(r.endContainer, r.endOffset)))
    }
    document.addEventListener('selectionchange', change)
    return () => document.removeEventListener('selectionchange', change)
  }, [file.text])
  return (
    <div className="fr-wrap">
      <div className="fr-code">
        <pre className="fr-gutter" aria-hidden="true">{gutterOf(file.text)}</pre>
        <pre className="fr-src"><code ref={code}>{body}</code></pre>
      </div>
      <AskChange range={range} file={{ id: file.id, name: file.name, version: file.version }} agentId={agentId} />
    </div>
  )
}

/**
 * Light edit: a plain textarea with highlighting drawn underneath (no editor engine). Nothing is saved until Save or Cmd+S, which writes one version with the version it was typed on;
 * if the Bot wrote meanwhile the save is refused and a merge view shows both. Unsaved text is kept in this window's storage (fileId + base version) and comes back after a relaunch.
 */
export function CodeEditor({ file, agentId, bar, onSaved }: { file: BotFile; agentId?: string; bar?: HTMLElement | null; onSaved(f: BotFile): void }) {
  const [text, setText] = useState(file.text)
  const [saved, setSaved] = useState(file.text) // the server's text at `base`
  const [base, setBase] = useState(file.version)
  const [theirs, setTheirs] = useState<BotFile | null>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | { err: string }>('idle')
  const [restored, setRestored] = useState(false)
  const [range, setRange] = useState<Range | null>(null)
  const ta = useRef<HTMLTextAreaElement>(null)
  const hl = useRef<HTMLPreElement>(null)
  const gut = useRef<HTMLPreElement>(null)
  const dirty = text !== saved
  const fx = useFieldExtensions({ surface: 'code', kind: 'textarea', path: file.name, agentId })
  useAttachControllers(fx.textarea, ta, () => ({ underlay: hl.current, stage: ta.current?.parentElement }))
  // The workbench tab's unsaved dot (components/tabKinds.tsx listens).
  useEffect(() => { window.dispatchEvent(new CustomEvent('wb:dirty', { detail: { fileId: file.id, dirty } })) }, [dirty, file.id])
  useEffect(() => () => { window.dispatchEvent(new CustomEvent('wb:dirty', { detail: { fileId: file.id, dirty: false } })) }, [file.id])
  const body = useHighlighted(file.name, text)

  // Opened with unsaved text from an earlier session: same base = restore it; the file moved on since = a conflict to resolve.
  useEffect(() => {
    const d = findDraft(store(), file.id)
    if (!d || d.text === file.text) return
    setText(d.text)
    if (d.base === file.version) { setRestored(true); return }
    setBase(d.base); setSaved('') // the base text is unknown; the merge view compares with the Bot's current text anyway
    setTheirs(file)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The Bot (or another window) wrote a newer version while this is open.
  useEffect(() => {
    const s = editState({ dirty, baseVersion: base, serverVersion: file.version })
    if (s === 'ok') return
    if (file.text === text) { setBase(file.version); setSaved(file.text); setTheirs(null); clearDrafts(store(), file.id) } // the same text arrived (our own save, or an identical edit)
    else if (s === 'adopt') { setText(file.text); setSaved(file.text); setBase(file.version); clearDrafts(store(), file.id) }
    else setTheirs(file)
  }, [file.version]) // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (next: string) => { setText(next); setRestored(false); putDraft(store(), file.id, base, next, saved) }
  const save = async () => {
    if (!dirty || status === 'saving' || theirs) return
    setStatus('saving')
    try {
      const f = await api.saveFile(file.id, base, text)
      setBase(f.version); setSaved(f.text); setStatus('idle'); setRestored(false)
      clearDrafts(store(), file.id)
      onSaved(f)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        try { setTheirs(await api.file(file.id)); setStatus({ err: CONFLICT_MSG }) } catch (e2) { setStatus({ err: fileErrText(e2) }) }
      } else setStatus({ err: fileErrText(e) })
    }
  }
  // Keep mine: carry the text over the Bot's version (saves as the next version). Take theirs: drop the unsaved text.
  const keepMine = () => { if (!theirs) return; setBase(theirs.version); setSaved(theirs.text); putDraft(store(), file.id, theirs.version, text, theirs.text); setTheirs(null); setStatus('idle'); ta.current?.focus() } // the banner's button unmounts: keep focus (and Cmd+S) in the editor
  const takeTheirs = () => { if (!theirs) return; setText(theirs.text); setSaved(theirs.text); setBase(theirs.version); setTheirs(null); setStatus('idle'); clearDrafts(store(), file.id); onSaved(theirs); ta.current?.focus() }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === 'KeyS') { e.preventDefault(); e.stopPropagation(); void save(); return }
    if (e.target === ta.current && fieldKeyDown(fx.textarea, e)) return
    if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.target === ta.current) {
      e.preventDefault()
      if (!document.execCommand('insertText', false, '  ')) { // keeps the native undo stack where it works
        const el = ta.current!
        el.setRangeText('  ', el.selectionStart, el.selectionEnd, 'end')
        edit(el.value)
      }
    }
  }
  const onScroll = () => {
    const el = ta.current
    if (!el) return
    if (hl.current) hl.current.style.transform = `translate(${-el.scrollLeft}px, ${-el.scrollTop}px)`
    if (gut.current) gut.current.scrollTop = el.scrollTop
  }
  const onSelect = () => { const el = ta.current; setRange(!el || el.selectionStart === el.selectionEnd ? null : lineRange(el.value, el.selectionStart, el.selectionEnd)) }

  const bits = (
    <>
      <span className={`hint tnum vh-status${dirty ? ' unsaved' : ''}`} role="status" aria-live="polite" title={typeof status === 'object' ? status.err : undefined}>
        {status === 'saving' ? t('Saving…') : typeof status === 'object' ? status.err : dirty ? (restored ? t('Unsaved (restored)') : t('Unsaved')) : `Saved v${base}`}
      </span>
      <Button type="button" disabled={!dirty || status === 'saving' || !!theirs} tip="Save (Cmd+S)" onClick={() => void save()} variant="primary" size="sm">{t('Save')}</Button>
    </>
  )
  return (
    <div className="file-editor fr-editor" onKeyDown={onKeyDown}>
      {bar ? createPortal(bits, bar) : <div className="editor-bar row gap"><span className="grow" />{bits}</div>}
      {theirs && (
        <div className="editor-conflict" role="alert">
          <div className="row gap">
            <strong className="grow">{CONFLICT_MSG}</strong>
            <Button type="button" onClick={takeTheirs} size="sm">{t('Take the Bot\'s')}</Button>
            <Button type="button" onClick={keepMine} variant="primary" size="sm">{t('Keep mine')}</Button>
          </div>
          <MergeDiff theirs={theirs.text} mine={text} />
          <span className="hint">{t('− is the Bot\'s version (v{version}), + is yours. Keep mine saves yours on top of it.', { version: theirs.version })}</span>
        </div>
      )}
      <div className="fr-wrap">
        <div className="fr-ed">
          <pre className="fr-gutter" ref={gut} aria-hidden="true">{gutterOf(text, true)}</pre>
          <div className="fr-stage">
            <pre className="fr-hl" ref={hl} aria-hidden="true"><code>{body}{'\n'}</code></pre>
            <textarea ref={ta} className="fr-ta" value={text} spellCheck={false} wrap="off" aria-label={`Edit ${file.name}`} autoFocus
              onChange={(e) => { fieldInput(fx.textarea, e); edit(e.target.value) }} onScroll={onScroll} onSelect={onSelect} onKeyUp={onSelect} />
            {fx.textarea.map((c, i) => <Fragment key={i}>{c.overlay()}</Fragment>)}
          </div>
        </div>
        <AskChange range={range} file={{ id: file.id, name: file.name, version: base }} agentId={agentId} disabledWhy={dirty ? 'Save first, so the Bot reads the same lines you see' : undefined} />
      </div>
    </div>
  )
}
