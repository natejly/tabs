import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../../api'
import { useApp } from '../../../context'
import { isHtmlFileName } from '../../../../../shared/htmlPage'
import { newFileTab } from '../../../lib/htmlPage'
import { openItem } from '../../../lib/stage'
import { Icon } from '../../../components/icons'
import { loadHighlight } from '../../../components/Markdown'
import { langOf } from '../../../lib/fileReview'
import { askConfirm, Banner, Button, Checkbox, EmptyState, Skeleton, Tip } from '../../../ui'
import type { TabCtx } from './index'
import { useFilesHere } from '../useCodeMachines'
import { on } from '../../../lib/bus'
import { takeOpenFile } from './openFile'
import { viewApi, type FileEntry, type Listing, type Preview } from './viewApi'
import { isMarkdownName, isMermaidName, isNotebookName, LargeText, MarkdownPreview, mediaKind, MediaPreview, MermaidFile, NotebookPreview } from './FileViews'
import './view.css'

/** A viewer preference kept across files and restarts. */
const usePref = (key: string, init: boolean): [boolean, (v: boolean) => void] => {
  const [v, set] = useState(() => { try { const x = localStorage.getItem(key); return x === null ? init : x === '1' } catch { return init } })
  return [v, (n) => { set(n); try { localStorage.setItem(key, n ? '1' : '0') } catch { /* private mode */ } }]
}

type Node = Listing | 'loading' | { err: string }
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** The preview's text, highlighted when the grammar is loaded (plain until then and for big files). */
function useHighlighted(name: string, text: string): ReactNode {
  const [hl, setHl] = useState<typeof import('../../../lib/highlight') | null>(null)
  useEffect(() => { void loadHighlight().then(setHl).catch(() => {}) }, [])
  const lang = langOf(name)
  return useMemo(() => (hl && lang && text.length < 20_000 ? hl.highlightCode(lang, text) : null) ?? text, [hl, lang, text])
}

function Code({ name, text, line, wrap }: { name: string; text: string; line?: number; wrap?: boolean }) {
  const body = useHighlighted(name, text)
  const box = useRef<HTMLDivElement>(null)
  const [hit, setHit] = useState<number | null>(null)
  useEffect(() => { // a Search in files pick or a path:line link scrolls to its line and marks it (line numbers only line up without wrapping)
    const el = box.current
    if (!el || !line || wrap) return setHit(null)
    const lh = parseFloat(getComputedStyle(el.querySelector('pre')!).lineHeight) || 18
    el.scrollTop = Math.max(0, (line - 3) * lh)
    setHit(parseFloat(getComputedStyle(el.querySelector('pre')!).paddingTop) + (line - 1) * lh)
  }, [line, wrap])
  const lines = Math.max(1, text.replace(/\n$/, '').split('\n').length)
  return (
    <div className="fr-code" data-testid="files-code" data-wrap={wrap || undefined} ref={box}>
      {hit !== null && <div className="fr-hit" style={{ top: hit }} aria-hidden="true" />}
      <pre className="fr-gutter" aria-hidden="true">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
      <pre className="fr-src"><code>{body}</code></pre>
    </div>
  )
}

function PreviewPane({ session, path, line, onBack, onDirty }: { session: TabCtx['session']; path: string; line?: number; onBack: () => void; onDirty(d: boolean): void }) {
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null) // the owner's text while editing; null = viewing
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState<{ text: string; stale: boolean } | null>(null)
  const [saved, setSaved] = useState(false)
  const load = useCallback(() => { setP(null); setErr(null); setDraft(null); setSaveErr(null); let live = true; viewApi.file(session.id, path).then((x) => live && setP(x), (e) => live && setErr(errText(e))); return () => { live = false } }, [session.id, path])
  useEffect(() => load(), [load])
  const dirty = draft !== null && p !== null && draft !== p.text
  useEffect(() => { onDirty(dirty) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps -- onDirty is the shell's stable setter
  useEffect(() => () => onDirty(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [autosave, setAutosave] = usePref('fv.autosave', true)
  const [wrap, setWrap] = usePref('fv.wrap', false)
  const [rendered, setRendered] = usePref('fv.rendered', false) // Markdown / Mermaid: source or rendered
  const [copied, setCopied] = useState(false)
  const inflight = useRef(false)
  const [tick, setTick] = useState(0)
  /** `auto` keeps the editor open (autosave); the Save button leaves it. */
  const save = async (auto = false) => {
    if (!p?.version || draft === null || inflight.current || !dirty) return
    inflight.current = true; if (!auto) setSaving(true); setSaveErr(null)
    const sent = draft
    try {
      const r = await viewApi.saveFile(session.id, path, sent, p.version)
      setP((x) => (x ? { ...x, text: sent, size: r.size, version: r.version } : x)); if (!auto) setDraft(null); setSaved(true); setTimeout(() => setSaved(false), 2500)
    } catch (e) { setSaveErr({ text: errText(e), stale: (e as { status?: number }).status === 409 }) } finally { inflight.current = false; setSaving(false); setTick((t) => t + 1) }
  }
  useEffect(() => { // autosave 500 ms after the last keystroke (a failed save waits for the next edit)
    if (!autosave || draft === null || !dirty || saveErr) return
    const t = setTimeout(() => void save(true), 500)
    return () => clearTimeout(t)
  }, [draft, autosave, tick]) // eslint-disable-line react-hooks/exhaustive-deps -- save reads the latest state through this render
  useEffect(() => { // the agent or another editor changed the file: show it unless the owner has unsaved edits
    if (!p) return
    const t = setInterval(() => {
      if (document.hidden || inflight.current) return
      viewApi.file(session.id, path).then((x) => {
        if (x.version === p.version && x.size === p.size) return
        if (draft !== null && draft !== p.text) return // the save will be refused with the usual message
        setP(x); if (draft !== null) setDraft(x.text)
      }, () => {})
    }, 3000)
    return () => clearInterval(t)
  }, [p, draft, session.id, path])
  const name = path.split('/').pop() ?? path
  const filesHere = useFilesHere(session.machineId)
  const editor = filesHere && typeof window.desktop?.openInEditor === 'function'
  const { select } = useApp()
  const asPage = filesHere && isHtmlFileName(name) && typeof window.desktop?.htmlPage?.open === 'function' // an HTML file of a session on this computer opens as a web page; a pick on it goes to this session
  const working = session.live && session.state === 'running'
  const media = mediaKind(name)
  const mdFile = isMarkdownName(name), mmdFile = isMermaidName(name), nbFile = isNotebookName(name)
  const toggleBox = (next: string) => { if (!p?.version) return; setSaveErr(null); void viewApi.saveFile(session.id, path, next, p.version).then((r) => setP((x) => (x ? { ...x, text: next, size: r.size, version: r.version } : x)), (e) => setSaveErr({ text: errText(e), stale: (e as { status?: number }).status === 409 })) }
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (draft !== null && p && draft === p.text) ta.current?.focus() }, [draft === null]) // eslint-disable-line react-hooks/exhaustive-deps -- focus once when editing starts
  return (
    <div className="fv-preview" data-testid="files-preview">
      <div className="fv-head">
        <Button size="sm" variant="ghost" className="fv-back" onClick={onBack}>Files</Button>
        <span className="fv-path truncate" title={path}>{path}{dirty && <span className="fv-dirty" role="img" aria-label="Unsaved changes" title="Unsaved changes"> ●</span>}</span>
        {p && <span className="hint tnum">{kb(p.size)}</span>}
        {saved && <span className="hint" role="status" data-testid="files-saved">Saved</span>}
        {p && !p.binary && !media && !p.truncated && <Button size="sm" variant="ghost" data-testid="files-copy" onClick={() => void navigator.clipboard.writeText(draft ?? p.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}>{copied ? 'Copied' : 'Copy'}</Button>}
        {p && !p.binary && !media && !nbFile && draft === null && !(rendered && (mdFile || mmdFile)) && <Button size="sm" variant="ghost" aria-pressed={wrap} data-testid="files-wrap" onClick={() => setWrap(!wrap)}>Wrap</Button>}
        {(mdFile || mmdFile) && draft === null && p && !p.binary && <Button size="sm" variant="ghost" aria-pressed={rendered} data-testid="files-render" onClick={() => setRendered(!rendered)}>{rendered ? 'Source' : 'Preview'}</Button>}
        {p?.version && !media && !(rendered && (mdFile || mmdFile)) && draft === null && <Button size="sm" variant="ghost" icon="edit" data-testid="files-edit" onClick={() => { setSaveErr(null); setDraft(p.text) }}>Edit</Button>}
        {draft !== null && <>
          <Button size="sm" variant="ghost" data-testid="files-cancel" disabled={saving} onClick={() => { if (!dirty) { setDraft(null); setSaveErr(null); return } void askConfirm({ title: 'Discard your changes?', body: `${name} has unsaved edits.`, confirmLabel: 'Discard', danger: true }).then((ok) => { if (ok) { setDraft(null); setSaveErr(null) } }) }}>Cancel</Button>
          <Checkbox checked={autosave} onChange={setAutosave} label="Autosave" />
          <Button size="sm" variant="primary" data-testid="files-save" disabled={saving || (!autosave && !dirty)} aria-busy={saving || undefined} onClick={() => { if (!dirty) setDraft(null); else void save() }}>{autosave ? 'Done' : 'Save'}</Button>
        </>}
        {asPage && draft === null && <Button size="sm" variant="ghost" icon="globe" data-testid="files-as-page" onClick={() => { openItem(newFileTab(session.agentId, { kind: 'path', path: `${session.cwd.replace(/\/$/, '')}/${path}`, sessionId: session.id })); select(session.agentId) }}>Open as page</Button>}
        {editor && draft === null && <Button size="sm" variant="ghost" icon="code" onClick={() => void window.desktop.openInEditor(`${session.cwd.replace(/\/$/, '')}/${path}`).catch(() => {})}>Open in editor</Button>}
      </div>
      {saveErr && <div className="fv-note" data-testid="files-save-err"><Banner kind="error">{saveErr.text}</Banner>{saveErr.stale && <Button size="sm" variant="ghost" data-testid="files-reload" onClick={() => { load() }}>Load the file as it is now (drops your edit)</Button>}</div>}
      {draft !== null && working && !saveErr && <p className="hint fv-note" data-testid="files-working-hint">The session is working. If it changes this file first, your save is refused and nothing is overwritten.</p>}
      {err ? <div className="fv-note"><Banner kind="error">{err}</Banner></div>
        : !p ? <div className="fv-note"><Skeleton lines={4} /></div>
        : media ? <MediaPreview sessionId={session.id} path={path} size={p.size} />
        : p.binary ? <p className="hint fv-note">No preview for this file. Binary, {kb(p.size)}.</p>
        : draft !== null ? <textarea ref={ta} className="fv-edit" data-testid="files-editor" aria-label={`Edit ${name}`} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={draft} readOnly={saving} data-wrap={wrap || undefined} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save() } }} />
        : <>
          {p.truncated ? <LargeText sessionId={session.id} path={path} size={p.size} render={(t) => <Code name={name} text={t} line={line} wrap={wrap} />} />
            : p.text === '' ? <p className="hint fv-note">Empty file.</p>
            : nbFile ? <NotebookPreview text={p.text} />
            : rendered && mdFile ? <MarkdownPreview text={p.text} onToggle={p.version ? toggleBox : undefined} />
            : rendered && mmdFile ? <MermaidFile text={p.text} source={<Code name={name} text={p.text} />} />
            : <Code name={name} text={p.text} line={line} wrap={wrap} />}
        </>}
    </div>
  )
}

/** Files view of the coding tab: the session worktree as a tree (folders load as they open) with a file preview the owner can edit and save back. `.git` is never listed and ignored files are hidden until asked. */
export default function FilesView({ session, setDirty }: TabCtx) {
  const id = session.id
  const dirty = useRef(false)
  const onDirty = useCallback((d: boolean) => { dirty.current = d; setDirty?.(d) }, [setDirty])
  const leave = useCallback(async () => !dirty.current || askConfirm({ title: 'Discard your changes?', body: 'This file has unsaved edits.', confirmLabel: 'Discard', danger: true }), [])
  const [ignored, setIgnored] = useState(false)
  const [nodes, setNodes] = useState<Record<string, Node>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [sel, setSel] = useState<string | null>(null)
  const [line, setLine] = useState<number | undefined>()
  const load = useCallback(async (dir: string) => {
    setNodes((n) => ({ ...n, [dir]: n[dir] && typeof n[dir] === 'object' && 'entries' in (n[dir] as object) ? n[dir]! : 'loading' }))
    try { const l = await viewApi.files(id, dir, ignored); setNodes((n) => ({ ...n, [dir]: l })) } catch (e) { setNodes((n) => ({ ...n, [dir]: { err: errText(e) } })) }
  }, [id, ignored])
  const reloadAll = useCallback(() => { setNodes({}); void load(''); for (const d of open) void load(d) }, [load, open])
  useEffect(() => { setNodes({}); setSel(null); setOpen(new Set()) }, [id])
  useEffect(() => { reloadAll() }, [id, ignored]) // eslint-disable-line react-hooks/exhaustive-deps -- a new session or the toggle re-reads what is open
  useEffect(() => { // Go to file / Search in files (Finder.tsx) hand a path over, possibly before this view mounted
    const take = () => { const f = takeOpenFile(id); if (f) void leave().then((ok) => { if (ok) { setSel(f.path); setLine(f.line) } }) }
    take()
    return on('code:open-file', (d) => { if ((d as { sessionId?: string } | undefined)?.sessionId === id) take() })
  }, [id, leave])
  const toggle = async (e: FileEntry) => {
    if (e.kind !== 'dir') { if (e.path !== sel && !(await leave())) return; setLine(undefined); return setSel(e.path) }
    const next = new Set(open)
    if (next.has(e.path)) next.delete(e.path)
    else { next.add(e.path); if (!nodes[e.path]) void load(e.path) }
    setOpen(next)
  }
  const rows = (dir: string, depth: number): ReactNode => {
    const n = nodes[dir]
    if (!n || n === 'loading') return depth === 0 ? <Skeleton lines={5} /> : <li className="fv-sub hint" style={{ paddingLeft: 12 + depth * 14 }}>Loading…</li>
    if ('err' in n) return <li className="fv-sub"><Banner kind="error">{n.err}</Banner></li>
    if (n.entries.length === 0) return depth === 0 ? <EmptyState title="This folder is empty" /> : <li className="fv-sub hint" style={{ paddingLeft: 12 + depth * 14 }}>Empty</li>
    return <>
      {n.entries.map((e) => (
        <li key={e.path}>
          <Button size="sm" variant="ghost" className="fv-row" data-kind={e.kind} data-ignored={e.ignored || undefined} data-selected={sel === e.path || undefined} disabled={e.blocked}
            aria-expanded={e.kind === 'dir' ? open.has(e.path) : undefined} aria-current={sel === e.path ? 'true' : undefined} onClick={() => void toggle(e)} style={{ paddingLeft: 8 + depth * 14 }}>
            <span className="fv-chev" aria-hidden="true">{e.kind === 'dir' && <Icon name="chevron" size={12} />}</span>
            <Icon name={e.kind === 'dir' ? 'folder' : 'file'} size={14} />
            <span className="truncate">{e.name}</span>
            {e.blocked && <span className="hint">hidden</span>}
          </Button>
          {e.kind === 'dir' && open.has(e.path) && <ul className="fv-list">{rows(e.path, depth + 1)}</ul>}
        </li>
      ))}
      {n.truncated && <li className="fv-sub hint">More entries than shown.</li>}
    </>
  }
  return (
    <div className="fv" data-testid="code-files" data-open={sel ? 'file' : 'tree'}>
      <div className="fv-tree">
        <div className="fv-bar">
          <strong className="truncate">Files</strong>
          <span className="grow" />
          <Checkbox checked={ignored} onChange={setIgnored} label="Show ignored" />
          <Tip label="Read the folder again"><Button size="sm" variant="ghost" icon="redo" aria-label="Refresh files" onClick={reloadAll} /></Tip>
        </div>
        <ul className="fv-list fv-root" aria-label="Worktree files">{rows('', 0)}</ul>
      </div>
      {sel ? <PreviewPane session={session} path={sel} line={line} onDirty={onDirty} onBack={() => void leave().then((ok) => { if (ok) setSel(null) })} /> : <div className="fv-preview fv-empty"><EmptyState title="Pick a file" desc="Open a file, then Edit to change it. Saved into the session's folder." /></div>}
    </div>
  )
}
