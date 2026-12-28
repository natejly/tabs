import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { api, errText } from '../../../api'
import { useApp } from '../../../context'
import { isHtmlFileName } from '../../../../../shared/htmlPage'
import { newFileTab } from '../../../lib/htmlPage'
import { openItem } from '../../../lib/stage'
import { EDITORS } from '../../../lib/editorPref'
import { Icon } from '../../../components/icons'
import { loadHighlight } from '../../../components/Markdown'
import { langOf } from '../../../lib/fileReview'
import { normalizeLf, restoreEndings, shebangLang } from '../../../lib/fileText'
import { askConfirm, Banner, Button, Checkbox, EmptyState, MenuTrigger, Skeleton, Tip, type MenuEntry } from '../../../ui'
import { ContextMenu } from '../../../ui/Menu' // the new menu: MenuEntry rows (ui.tsx's is the legacy MenuItem one)
import { emit } from '../../../lib/bus'
import { clampTreeW, dragSet, fileIcon, flattenChain, mentionText, selectRow, stepRow } from './filesTree'
import { isRemoteServer } from '../FolderBrowser'
import type { TabCtx } from './index'
import { useFilesHere } from '../useCodeMachines'
import { on } from '../../../lib/bus'
import { isFolder, takeOpenFile } from './openFile'
import { openFileTab } from './fileTab'
import { rememberScroll, scrollOf } from './fileScroll'
import { ReviewSelection } from './ReviewSelection'
import { useReviews } from './reviewComments'
import { HOST, hostApi, viewApi, type FileEntry, type HostFolder, type Listing, type Preview } from './viewApi'
import { EditConflict } from './EditConflict'
import { PdfFile, previewKind, TableFile, ZipFile } from './FilePreviews'
import { isMarkdownName, isMermaidName, isNotebookName, LargeText, MarkdownPreview, mediaKind, MediaPreview, MermaidFile, NotebookPreview } from './FileViews'
import './view.css'
import { codeWrapDefault } from '../../../lib/codeWrap'
import { canCopyFile, copyFile } from '../../../lib/copyFile'
import { onViewSetting } from '../viewPrefs'
import { t } from '../../../../../shared/i18n'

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
  const lang = langOf(name) || shebangLang(text)
  return useMemo(() => (hl && lang && text.length < 20_000 ? hl.highlightCode(lang, text) : null) ?? text, [hl, lang, text])
}

/** The visual rows each logical line of a wrapped `<pre>` takes, so the gutter can number a wrapped line once and leave its other rows blank. */
export function wrapRows(pre: HTMLElement): number[] {
  const lh = (parseFloat(getComputedStyle(pre).lineHeight) || 18) * (pre.offsetHeight ? pre.getBoundingClientRect().height / pre.offsetHeight : 1) // a dialog still scaling in measures small
  const rowsOf = (r: Range) => Math.max(1, Math.round(r.getBoundingClientRect().height / lh))
  const w = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT)
  const out: number[] = []
  let r: Range | null = null, last: Text | null = null
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = n as Text, d = t.data
    let from = 0
    if (!r) { r = document.createRange(); r.setStart(t, 0) }
    for (let i = d.indexOf('\n'); i !== -1; i = d.indexOf('\n', from)) {
      r.setEnd(t, i); out.push(rowsOf(r))
      from = i + 1; r = document.createRange(); r.setStart(t, from)
    }
    last = t
  }
  if (r && last) { r.setEnd(last, last.data.length); out.push(rowsOf(r)) }
  return out
}

function Code({ name, text, line, wrap, review, startLine = 1 }: { name: string; text: string; line?: number; wrap?: boolean; review?: { sid: string; path: string }; startLine?: number }) {
  const body = useHighlighted(name, text)
  const box = useRef<HTMLDivElement>(null)
  const [hit, setHit] = useState<number | null>(null)
  const lines = Math.max(1, text.replace(/\n$/, '').split('\n').length)
  const [rows, setRows] = useState<number[] | null>(null) // wrapped only: visual rows per line
  useLayoutEffect(() => {
    const pre = box.current?.querySelector<HTMLElement>('.fr-src')
    if (!wrap || !pre) return setRows(null)
    const measure = () => setRows(wrapRows(pre).slice(0, lines))
    measure()
    const ro = new ResizeObserver(measure); ro.observe(pre)
    return () => ro.disconnect()
  }, [wrap, text, body, lines])
  const [metric, setMetric] = useState<{ lh: number; pad: number } | null>(null)
  useEffect(() => { const pre = box.current?.querySelector('pre'); if (pre) { const cs = getComputedStyle(pre); setMetric({ lh: parseFloat(cs.lineHeight) || 18, pad: parseFloat(cs.paddingTop) || 0 }) } }, [wrap, text])
  /** Rows above line n (1-based): wrapped lines take several. */
  const above = (n: number): number => (rows ? rows.slice(0, n - 1).reduce((a, b) => a + b, 0) : n - 1)
  const went = useRef('') // the line already scrolled to, wrapped or not: the file changing on disk must not pull the reader back to it
  useEffect(() => { // a Search in files pick or a path:line link scrolls to its line and marks it
    const el = box.current
    const to = line ? `${line}:${!!wrap}` : ''
    if (!to) went.current = ''
    if (!el || !line || !metric || (wrap && !rows)) return setHit(null)
    if (went.current !== to) { went.current = to; el.scrollTop = Math.max(0, above(Math.max(1, Math.min(line, lines) - 2)) * metric.lh) }
    setHit(line > lines ? null : metric.pad + above(line) * metric.lh)
  }, [line, wrap, rows, metric, lines]) // eslint-disable-line react-hooks/exhaustive-deps -- `above` reads rows
  const kept = useReviews(review?.sid ?? '') // comments and quotes waiting in the composer show a bar beside their lines
  const marks = review && metric && (!wrap || rows) ? kept.filter((i) => i.path === review.path && i.start !== undefined && !i.old) : []
  const gutter = Array.from({ length: lines }, (_, i) => `${startLine + i}${rows ? '\n'.repeat((rows[i] ?? 1) - 1) : ''}`).join('\n')
  return (
    <div className="fr-code" data-testid="files-code" data-wrap={wrap || undefined} ref={box} tabIndex={0}>
      {review && <ReviewSelection root={box} sid={review.sid} mode="file" path={review.path} />}
      {marks.map((i) => <div key={i.id} className="fr-mark" style={{ top: metric!.pad + above(i.start!) * metric!.lh, height: (above((i.end ?? i.start!) + 1) - above(i.start!)) * metric!.lh }} aria-hidden="true" />)}
      {hit !== null && <div className="fr-hit" style={{ top: hit, height: ((rows?.[line! - 1] ?? 1) * (metric?.lh ?? 18)) }} aria-hidden="true" />}
      <pre className="fr-gutter" aria-hidden="true">{gutter}</pre>
      <pre className="fr-src"><code>{body}</code></pre>
    </div>
  )
}

/** A failed save: a 409 is a stale version; no answer (offline) or a 403 (no write access for now) keep the edit and try again. */
const saveFailure = (e: unknown): { text: string; stale: boolean; retry?: boolean } => {
  const status = (e as { status?: number }).status
  if (status === 403) return { text: `${errText(e)} Your edits are kept here and saved when write access returns.`, stale: false, retry: true }
  if (status === undefined) return { text: 'No connection. Your edits are kept here and saved when it returns.', stale: false, retry: true }
  return { text: errText(e), stale: status === 409 }
}

/** Asks the pane whether its file may be left. What Autosave has not written yet is saved first; only what could not be saved, or an edit with Autosave off, is asked about. */
export type LeaveFile = MutableRefObject<(() => Promise<boolean>) | null>

/** A file's viewer and editor. In the Files view it has a Back and clickable crumbs; as a tab of its own (`FilePane`) or over the chat (`FileDialog`) it has neither. `line` shows the source at that line, whatever view the file was last left in. */
export function PreviewPane({ session, path, line, autoFocus, onBack, onDirty, leaving, onCrumb, onList, onGo }: { session: TabCtx['session']; path: string; line?: number; /** The text takes the focus once it is in, so the arrow keys scroll it. */ autoFocus?: boolean; onBack?: () => void; onDirty(d: boolean): void; leaving?: LeaveFile; onCrumb?: (dir: string) => void; onList?: (dir: string) => Promise<FileEntry[]>; onGo?: (e: FileEntry) => void }) {
  const [crumbMenu, setCrumbMenu] = useState<{ x: number; y: number; items: MenuEntry[]; label: string } | null>(null)
  const sibMenu = (parent: string, ev: React.MouseEvent) => { // the crumb's dropdown: the entries beside it, to jump to one
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect()
    void onList?.(parent).then((es) => setCrumbMenu({ x: r.left, y: r.bottom, label: parent || 'Worktree', items: es.length ? es.map((e) => ({ label: e.name, icon: e.kind === 'dir' ? 'folder' as const : 'file' as const, disabled: e.blocked, onSelect: () => onGo?.(e) })) : [{ label: t('Empty'), disabled: true, onSelect: () => {} }] })).catch(() => {})
  }
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null) // the owner's text while editing; null = viewing
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState<{ text: string; stale: boolean; retry?: boolean } | null>(null)
  const [gone, setGone] = useState(false) // the file was renamed or deleted: it does not come back
  const [saved, setSaved] = useState(false)
  const load = useCallback(() => { setP(null); setErr(null); setDraft(null); setSaveErr(null); let live = true; viewApi.file(session.id, path).then((x) => live && setP(x), (e) => live && setErr((e as { status?: number }).status === 404 ? t('This file was not found. It may have been renamed, moved or deleted.') : errText(e))); return () => { live = false } }, [session.id, path])
  useEffect(() => load(), [load])
  const dirty = draft !== null && p !== null && draft !== normalizeLf(p.text)
  useEffect(() => { // an edit not saved yet must not vanish on reload or quit without a warning
    if (!dirty) return
    const g = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', g)
    return () => window.removeEventListener('beforeunload', g)
  }, [dirty])
  useEffect(() => { onDirty(dirty) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps -- onDirty is the shell's stable setter
  useEffect(() => () => onDirty(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [autosave, setAutosave] = usePref('fv.autosave', true)
  const [wrapDef, setWrapDef] = useState(true) // the wrap setting; the Wrap button below overrides it until the setting changes
  useEffect(() => { void api.settings().then((x) => setWrapDef((x.plugins?.['claude-code'] as Record<string, unknown> | undefined)?.fileWrap !== false)).catch(() => {}) }, [])
  const [wrapSet, setWrapSet] = useState<boolean | null>(() => { try { const x = localStorage.getItem('fv.wrap'); return x === null ? null : x === '1' } catch { return null } })
  useEffect(() => onViewSetting((s) => { if (s.setting === 'fileWrap') { setWrapDef(s.value !== false); setWrapSet(null) } }), [])
  const wrap = wrapSet ?? (wrapDef || codeWrapDefault()) // Display > wrap code lines turns it on too
  const setWrap = (v: boolean) => { setWrapSet(v); try { localStorage.setItem('fv.wrap', v ? '1' : '0') } catch { /* private mode */ } }
  const [atLine, setAtLine] = useState(!!line) // a linked line is a line of the source: the view the file would open in waits until a toggle asks for it
  useEffect(() => { if (line) setAtLine(true) }, [line])
  const [renderedPref, setRenderedPref] = usePref('fv.rendered', false) // Markdown / Mermaid: source or rendered
  const rendered = renderedPref && !atLine
  const setRendered = (v: boolean) => { setAtLine(false); setRenderedPref(v) }
  const [copied, setCopied] = useState(false)
  const inflight = useRef(false)
  const held = useRef(false) // the Discard question is up: no save may run behind it, or Discard would keep the edit
  const [tick, setTick] = useState(0)
  /** `auto` keeps the editor open (autosave); the Save button leaves it. */
  const save = async (auto = false) => {
    if (!p?.version || draft === null || inflight.current || !dirty || (auto && held.current)) return
    inflight.current = true; if (!auto) setSaving(true); setSaveErr((e) => (e?.retry ? e : null))
    const sent = restoreEndings(p.text, draft) // the textarea holds LF only; the file keeps its own line endings
    try {
      const r = await viewApi.saveFile(session.id, path, sent, p.version)
      setP((x) => (x ? { ...x, text: sent, size: r.size, version: r.version } : x)); if (!auto) setDraft(null); setSaved(true); setTimeout(() => setSaved(false), 2500)
    } catch (e) { setSaveErr(saveFailure(e)) } finally { inflight.current = false; setSaving(false); setTick((t) => t + 1) }
  }
  /** Saves the owner's text over the version they were just shown; a newer one still refuses, and asks again. */
  const keepMine = async (theirs: Preview) => {
    if (draft === null || !p || !theirs.version || inflight.current) return
    inflight.current = true; setSaving(true)
    const sent = restoreEndings(p.text, draft)
    try {
      const r = await viewApi.saveFile(session.id, path, sent, theirs.version)
      setP({ ...theirs, text: sent, size: r.size, version: r.version }); setSaveErr(null); setSaved(true); setTimeout(() => setSaved(false), 2500)
    } catch (e) { setSaveErr(saveFailure(e)) } finally { inflight.current = false; setSaving(false) }
  }
  useEffect(() => { // autosave 500 ms after the last keystroke (a failed save waits for the next edit)
    if (!autosave || draft === null || !dirty || (saveErr && !saveErr.retry)) return
    const t = setTimeout(() => void save(true), 500)
    return () => clearTimeout(t)
  }, [draft, autosave, tick]) // eslint-disable-line react-hooks/exhaustive-deps -- save reads the latest state through this render
  /** Asks before an edit is dropped; no lets Autosave go on. A save already sent cannot be taken back, so while one runs the question does not promise to discard it. */
  const discard = async (then: (ok: boolean) => void) => {
    held.current = true
    const ok = await askConfirm(inflight.current
      ? { title: t('Leave before this file is saved?'), body: t('The save has not finished. Your latest edits may or may not end up in the file.'), confirmLabel: t('Leave'), danger: true }
      : { title: t('Discard your changes?'), body: t('This file has unsaved edits.'), confirmLabel: t('Discard'), danger: true })
    if (ok) { setDraft(null); setSaveErr(null) } else { held.current = false; setTick((n) => n + 1) }
    then(ok)
  }
  const [leave, setLeave] = useState<{ go(ok: boolean): void; /** The editor's Cancel: nothing more is saved. */ drop?: boolean } | null>(null)
  useEffect(() => { if (!leaving) return; leaving.current = () => new Promise((go) => setLeave({ go })); return () => { leaving.current = null } }, [leaving])
  useEffect(() => { // on the way out: runs again after each save, so it always judges what is on disk now
    if (!leave || held.current) return
    const end = (ok: boolean) => { setLeave(null); leave.go(ok) }
    const ask = () => void discard(end)
    if (!dirty) return end(true)
    if (!inflight.current) { if (leave.drop || !autosave || saveErr) return ask(); void save() }
    const h = setTimeout(ask, 2000) // a server that does not answer must not keep the owner here
    return () => clearTimeout(h)
  }, [leave, dirty, tick]) // eslint-disable-line react-hooks/exhaustive-deps -- the rest is read as of that save
  useEffect(() => { // no connection, or no write access for now: the edit stays in the editor and is saved again when it returns
    if (!saveErr?.retry || draft === null) return
    const again = () => void save(true)
    const t = setInterval(again, 5000)
    window.addEventListener('online', again)
    return () => { clearInterval(t); window.removeEventListener('online', again) }
  }, [saveErr?.retry, draft, p]) // eslint-disable-line react-hooks/exhaustive-deps -- save reads the latest state through this render
  useEffect(() => { // the agent or another editor changed the file: show it unless the owner has unsaved edits
    if (!p) return
    const t = setInterval(() => {
      if (document.hidden || inflight.current) return
      viewApi.file(session.id, path).then((x) => {
        if (x.version === p.version && x.size === p.size && x.mtimeMs === p.mtimeMs) return
        if (draft !== null && draft !== normalizeLf(p.text)) return // the save will be refused with the usual message
        setP(x); if (draft !== null) setDraft(normalizeLf(x.text))
      }, (e) => { if ((e as { status?: number }).status === 404) setGone(true) })
    }, 3000)
    return () => clearInterval(t)
  }, [p, draft, session.id, path])
  const name = path.split('/').pop() ?? path
  const filesHere = useFilesHere(session.machineId)
  const { select } = useApp()
  const asPage = filesHere && !session.id.startsWith(HOST) && isHtmlFileName(name) && typeof window.desktop?.htmlPage?.open === 'function' // an HTML file of a session on this computer opens as a web page; a pick on it goes to this session
  const working = session.live && session.state === 'running'
  const [svgPick, setSvgPick] = useState(false) // an SVG shows as an image; this shows and edits its source
  const isSvg = name.toLowerCase().endsWith('.svg'), svgSrc = svgPick || (isSvg && atLine)
  const setSvgSrc = (v: boolean) => { setAtLine(false); setSvgPick(v) }
  const media = svgSrc ? null : mediaKind(name)
  const mdFile = isMarkdownName(name), mmdFile = isMermaidName(name), nbFile = isNotebookName(name)
  const doc = previewKind(name)
  const [tablePref, setTablePref] = usePref('fv.table', true) // CSV / TSV: the table or the source
  const table = tablePref && !atLine
  const setTable = (v: boolean) => { setAtLine(false); setTablePref(v) }
  const whole = doc === 'pdf' || doc === 'zip' // bytes, not text: nothing to copy, wrap or edit
  const asTable = doc === 'table' && table && draft === null && !!p && !p.binary && !p.truncated
  const toggleBox = (next: string) => { if (!p?.version) return; setSaveErr(null); void viewApi.saveFile(session.id, path, next, p.version).then((r) => setP((x) => (x ? { ...x, text: next, size: r.size, version: r.version } : x)), (e) => setSaveErr(saveFailure(e))) }
  const saveAs = () => void viewApi.download(session.id, path).then((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000) }).catch((x) => setErr(errText(x)))
  const ta = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { // back on a file: the scroll position it had (the first scrolling child, once its text is in)
    const top = line ? 0 : scrollOf(session.id, path) // a linked line wins
    if (!p || !top) return
    const f = requestAnimationFrame(() => { const el = Array.from(box.current?.querySelectorAll<HTMLElement>('*') ?? []).find((x) => x.scrollHeight > x.clientHeight && /auto|scroll/.test(getComputedStyle(x).overflowY)); if (el) el.scrollTop = top })
    return () => cancelAnimationFrame(f)
  }, [p === null, session.id, path]) // eslint-disable-line react-hooks/exhaustive-deps -- once per file load
  useEffect(() => { if (autoFocus && p && document.activeElement?.contains(box.current)) box.current?.querySelector<HTMLElement>('.fr-code')?.focus({ preventScroll: true }) }, [p === null]) // eslint-disable-line react-hooks/exhaustive-deps -- once per file load, and only if nothing inside was focused meanwhile
  const past = line && atLine && draft === null && p && !p.binary && !p.truncated && p.text ? p.text.replace(/\n$/, '').split('\n').length : 0
  useEffect(() => { if (draft !== null && p && draft === normalizeLf(p.text)) ta.current?.focus() }, [draft === null]) // eslint-disable-line react-hooks/exhaustive-deps -- focus once when editing starts
  return (
    <div className="fv-preview" data-testid="files-preview" ref={box} onScrollCapture={(e) => { if (e.target instanceof HTMLElement && e.target.scrollHeight > e.target.clientHeight) rememberScroll(session.id, path, e.target.scrollTop) }}>
      <div className="fv-head">
        {onBack && <Button size="sm" variant="ghost" className="fv-back" onClick={onBack}>{t('Files')}</Button>}
        <span className="fv-path truncate" title={path} aria-label={t('Path')}>{path.split('/').map((seg, i, a) => { const parent = a.slice(0, i).join('/'); return (
          <span key={i} className="fv-crumbs">
            {i === a.length - 1 || !onCrumb ? <span>{seg}</span> : <Button variant="ghost" className="fv-crumb" onClick={() => onCrumb(a.slice(0, i + 1).join('/'))}>{seg}</Button>}
            {onList ? <Button variant="ghost" className="fv-crumb fv-sib" aria-label={`Entries beside ${seg}`} aria-haspopup="menu" onClick={(ev) => sibMenu(parent, ev)}>{i === a.length - 1 ? '' : '/'}<Icon name="chevron" size={10} /></Button> : i < a.length - 1 && '/'}
          </span>) })}{dirty && <span className="fv-dirty" role="img" aria-label={t('Unsaved changes')} title={t('Unsaved changes')}> ●</span>}</span>
        {p && <span className="hint tnum">{kb(p.size)}</span>}
        {saved && <span className="hint" role="status" data-testid="files-saved">{t('Saved')}</span>}
        {p && !p.binary && !media && !whole && !p.truncated && <Button size="sm" variant="ghost" data-testid="files-copy" onClick={() => void navigator.clipboard.writeText(draft ?? p.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}>{copied ? t('Copied') : t('Copy')}</Button>}
        {isSvg && draft === null && <Button size="sm" variant="ghost" aria-pressed={svgSrc} data-testid="files-svg-src" onClick={() => setSvgSrc(!svgSrc)}>{svgSrc ? t('Image') : t('Source')}</Button>}
        {p && !p.binary && !media && !whole && !asTable && !nbFile && draft === null && !(rendered && (mdFile || mmdFile)) && <Button size="sm" variant="ghost" aria-pressed={wrap} data-testid="files-wrap" onClick={() => setWrap(!wrap)}>{t('Wrap')}</Button>}
        {(mdFile || mmdFile) && draft === null && p && !p.binary && <Button size="sm" variant="ghost" aria-pressed={rendered} data-testid="files-render" onClick={() => setRendered(!rendered)}>{rendered ? t('Source') : t('Preview')}</Button>}
        {doc === 'table' && draft === null && p && !p.binary && !p.truncated && <Button size="sm" variant="ghost" aria-pressed={table} data-testid="files-table-toggle" onClick={() => setTable(!table)}>{table ? t('Source') : t('Table')}</Button>}
        {p?.version && !gone && !media && !whole && !asTable && !(rendered && (mdFile || mmdFile)) && draft === null && <Button size="sm" variant="ghost" icon="edit" data-testid="files-edit" onClick={() => { held.current = false; setSaveErr(null); setDraft(normalizeLf(p.text)) }}>{t('Edit')}</Button>}
        {draft !== null && <>
          <Button size="sm" variant="ghost" data-testid="files-cancel" disabled={saving} onClick={() => setLeave({ drop: true, go: (ok) => { if (ok) { setDraft(null); setSaveErr(null) } } })}>{t('Cancel')}</Button>
          <Checkbox checked={autosave} onChange={setAutosave} label={t('Autosave')} />
          <Button size="sm" variant="primary" data-testid="files-save" disabled={saving || (!autosave && !dirty)} aria-busy={saving || undefined} onClick={() => { if (!dirty) setDraft(null); else void save() }}>{autosave ? t('Done') : t('Save')}</Button>
        </>}
        {asPage && draft === null && <Button size="sm" variant="ghost" icon="globe" data-testid="files-as-page" onClick={() => { openItem(newFileTab(session.agentId, { kind: 'path', path: `${session.cwd.replace(/\/$/, '')}/${path}`, sessionId: session.id })); select(session.agentId) }}>{t('Open as page')}</Button>}
      </div>
      {crumbMenu && <ContextMenu x={crumbMenu.x} y={crumbMenu.y} items={crumbMenu.items} onClose={() => setCrumbMenu(null)} label={crumbMenu.label} />}
      {gone && <div className="fv-note" data-testid="files-gone"><Banner kind="error">{t('This file was renamed or deleted. It is shown as it was.')}</Banner></div>}
      {p?.encoding && <p className="hint fv-note" data-testid="files-encoding">{t('Not UTF-8: decoded as {v0}. Read only.', { v0: p.encoding.toUpperCase() })}</p>}
      {saveErr?.stale && draft !== null ? <EditConflict read={() => viewApi.file(session.id, path)} mine={draft} at={saveErr} onKeep={(x) => void keepMine(x)} onTake={(x) => { setP(x); setDraft(null); setSaveErr(null) }} />
        : saveErr && <div className="fv-note" data-testid="files-save-err"><Banner kind="error">{saveErr.text}</Banner>{saveErr.stale && <Button size="sm" variant="ghost" data-testid="files-reload" onClick={() => { load() }}>{t('Load the file as it is now')}</Button>}</div>}
      {draft !== null && working && !saveErr && <p className="hint fv-note" data-testid="files-working-hint">{t('The session is working. If it changes this file first, your save is refused and nothing is overwritten.')}</p>}
      {line !== undefined && past > 0 && line > past && <p className="hint fv-note" role="status" data-testid="files-past-end">{t('Line {line} is past the end of this file. It has {n} lines.', { line, n: past })}</p>}
      {err ? <div className="fv-note" data-testid="files-err"><Banner kind="error" onRetry={load}>{err}</Banner></div>
        : !p ? <div className="fv-note"><Skeleton lines={4} /></div>
        : media ? <MediaPreview sessionId={session.id} path={path} stamp={`${p.size}:${p.mtimeMs ?? 0}`} cwd={filesHere ? session.cwd.replace(/\/$/, '') : undefined} onSave={saveAs} />
        : doc === 'pdf' ? <PdfFile sessionId={session.id} path={path} stamp={`${p.size}:${p.mtimeMs ?? 0}`} />
        : doc === 'zip' ? <ZipFile sessionId={session.id} path={path} stamp={`${p.size}:${p.mtimeMs ?? 0}`} />
        : asTable ? <TableFile name={name} text={p.text} />
        : p.binary ? <p className="hint fv-note" data-testid="files-binary">{t('No preview for this file. Binary, {size}.', { size: kb(p.size) })} <Button size="sm" variant="ghost" onClick={saveAs}>{t('Save')}</Button></p>
        : draft !== null ? <textarea ref={ta} className="fv-edit" data-testid="files-editor" aria-label={`Edit ${name}`} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={draft} readOnly={saving} data-wrap={wrap || undefined} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save() } }} />
        : <>
          {p.truncated ? <LargeText sessionId={session.id} path={path} size={p.size} lang={langOf(name) || shebangLang(p.text)} onSave={saveAs} remote={!filesHere} line={line} />
            : p.text === '' ? <p className="hint fv-note">{t('Empty file.')}</p>
            : nbFile ? <NotebookPreview text={p.text} />
            : rendered && mdFile ? <MarkdownPreview text={p.text} onToggle={p.version ? toggleBox : undefined} sessionId={session.id} path={path} />
            : rendered && mmdFile ? <MermaidFile text={p.text} source={<Code name={name} text={p.text} />} />
            : <Code name={name} text={p.text} line={line} wrap={wrap} review={session.id.startsWith(HOST) ? undefined : { sid: session.id, path }} />}
        </>}
    </div>
  )
}

const OPEN_KEY = (cwd: string) => `fv-open:${cwd}`
const W_KEY = 'fv-tree-w'
const readOpen = (cwd: string): string[] => { try { const v = JSON.parse(localStorage.getItem(OPEN_KEY(cwd)) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 500) : [] } catch { return [] } }
const readW = (): number => { try { return clampTreeW(Number(localStorage.getItem(W_KEY)) || 256) } catch { return 256 } }
const EXPAND_CAP = 150 // Expand all reads at most this many folders; ignored ones are skipped

/** Files view of the coding tab: the session worktree as a tree (folders load as they open; the open ones are remembered per worktree; single-folder runs show as one row) with a file preview the owner can edit and save back. `.git` is never listed and ignored files are hidden until asked. */
function FilesTree({ session, setDirty, head, leaveOpen }: TabCtx & { /** The header's left side (the folder switcher); absent: the word Files. */ head?: ReactNode; /** For the switcher, whose pick remounts this tree: asks the open file whether it may be left. */ leaveOpen?: LeaveFile }) {
  const id = session.id
  const host = id.startsWith(HOST) // a host folder outside the workspace: read only, no search, no chat mentions
  const cwd = session.cwd.replace(/\/$/, '')
  const filesHere = useFilesHere(session.machineId)
  const dirty = useRef(false)
  const onDirty = useCallback((d: boolean) => { dirty.current = d; setDirty?.(d) }, [setDirty])
  const leaving: LeaveFile = useRef(null)
  const leave = useCallback(async () => !dirty.current || !leaving.current || leaving.current(), [])
  useEffect(() => { if (!leaveOpen) return; leaveOpen.current = leave; return () => { leaveOpen.current = null } }, [leave, leaveOpen])
  const [ignored, setIgnored] = useState(false)
  const [nodes, setNodes] = useState<Record<string, Node>>({})
  const [open, setOpen] = useState<Set<string>>(() => new Set(readOpen(cwd)))
  const [sel, setSel] = useState<string | null>(null)
  const [line, setLine] = useState<number | undefined>()
  const [w, setW] = useState(readW)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<string[] | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; e: FileEntry; copyable: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [hidden, setHidden] = usePref('fv.tree-hidden', false) // the tree column can be hidden to give the file the whole panel
  const search = useRef<HTMLInputElement>(null)
  const treeEl = useRef<HTMLDivElement>(null)
  const [multi, setMulti] = useState<ReadonlySet<string>>(new Set()) // rows picked with Shift or Cmd click, or Shift+arrows
  const anchor = useRef<string | null>(null)
  const [, setRendered] = usePref('fv.rendered', false)
  const [pv, setPv] = useState(0) // remounts the open file so it re-reads the Markdown preview choice
  const load = useCallback(async (dir: string, openIt = false) => {
    setNodes((n) => ({ ...n, [dir]: n[dir] && typeof n[dir] === 'object' && 'entries' in (n[dir] as object) ? n[dir]! : 'loading' }))
    try {
      const l = await viewApi.files(id, dir, ignored)
      setNodes((n) => ({ ...n, [dir]: l }))
      const only = l.entries.length === 1 && !l.truncated ? l.entries[0]! : null
      if (openIt && only?.kind === 'dir' && !only.blocked) { setOpen((o) => new Set(o).add(only.path)); void load(only.path, true) } // a single-folder run opens through to its end
    } catch (e) { setNodes((n) => ({ ...n, [dir]: { err: errText(e) } })) }
  }, [id, ignored])
  const reloadAll = useCallback(() => { setNodes({}); void load(''); for (const d of open) void load(d) }, [load, open])
  useEffect(() => { setNodes({}); setSel(null); setMulti(new Set()); setOpen(new Set(readOpen(cwd))); setQ('') }, [id]) // eslint-disable-line react-hooks/exhaustive-deps -- cwd follows id
  useEffect(() => { reloadAll() }, [id, ignored]) // eslint-disable-line react-hooks/exhaustive-deps -- a new session or the toggle re-reads what is open
  useEffect(() => { try { localStorage.setItem(OPEN_KEY(cwd), JSON.stringify([...open].slice(0, 500))) } catch { /* no storage: expansion is not remembered */ } }, [open, cwd])
  useEffect(() => { // the tree's search: the server's path search, up to 200 matches
    const t = q.trim()
    if (!t) { setHits(null); return }
    let live = true
    const h = setTimeout(() => { viewApi.find(id, t).then((f) => live && setHits(f.map((x) => x.path)), () => live && setHits([])) }, 200)
    return () => { live = false; clearTimeout(h) }
  }, [q, id])
  useEffect(() => { // Go to file / Search in files (Finder.tsx) hand a path over, possibly before this view mounted
    const take = () => { const f = takeOpenFile(id); if (f) void leave().then(async (ok) => {
      if (!ok) return
      // a link in a reply may name a folder: only the server knows
      const dirs = f.line === undefined && f.path ? f.path.split('/').map((_, i, a) => a.slice(0, i + 1).join('/')) : []
      const folder = f.path === '' || (dirs.length > 0 && await isFolder(id, f.path).catch(() => false))
      if (!folder) { setSel(f.path); setLine(f.line); return }
      setHidden(false); setSel(null); setOpen((o) => new Set([...o, ...dirs])); for (const d of dirs) void load(d)
    }) }
    take()
    return on('code:open-file', (d) => { if ((d as { sessionId?: string } | undefined)?.sessionId === id) take() })
  }, [id, leave]) // eslint-disable-line react-hooks/exhaustive-deps -- load and ignored only matter at the moment of the pick
  const pick = async (path: string, preview = false) => { // asked before anything changes: a preview remounts the pane, and with it goes the editor
    if ((preview || path !== sel) && !(await leave())) return
    if (preview) { setRendered(true); setPv((n) => n + 1) }
    setLine(undefined); setSel(path)
  }
  const toggle = async (e: FileEntry) => {
    if (e.kind !== 'dir') return pick(e.path)
    const next = new Set(open)
    if (next.has(e.path)) next.delete(e.path)
    else { next.add(e.path); if (!nodes[e.path]) void load(e.path, true) }
    setOpen(next)
  }
  const collapseAll = () => setOpen(new Set())
  const expandAll = async () => { // breadth first, bounded
    setBusy(true)
    try {
      const next = new Set(open); const queue = ['']; let reads = 0
      while (queue.length && reads < EXPAND_CAP) {
        const dir = queue.shift()!
        let l = nodes[dir]
        if (!l || typeof l !== 'object' || !('entries' in l)) { reads++; try { l = await viewApi.files(id, dir, ignored); const got = l; setNodes((n) => ({ ...n, [dir]: got })) } catch { continue } }
        for (const e of l.entries) if (e.kind === 'dir' && !e.ignored && !e.blocked) { next.add(e.path); queue.push(e.path) }
      }
      setOpen(next)
    } finally { setBusy(false) }
  }
  const startResize = (ev: React.PointerEvent) => {
    ev.preventDefault()
    const x0 = ev.clientX; const w0 = w
    const move = (m: PointerEvent) => setW(clampTreeW(w0 + m.clientX - x0))
    const up = (m: PointerEvent) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); try { localStorage.setItem(W_KEY, String(clampTreeW(w0 + m.clientX - x0))) } catch { /* not remembered */ } }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const nudge = (d: number) => { const n = clampTreeW(w + d); setW(n); try { localStorage.setItem(W_KEY, String(n)) } catch { /* not remembered */ } }
  const abs = (p: string) => `${cwd}/${p}`
  const entryOf = (p: string): FileEntry | undefined => { for (const n of Object.values(nodes)) if (typeof n === 'object' && 'entries' in n) { const e = n.entries.find((x) => x.path === p); if (e) return e } return undefined }
  const isFile = (p: string) => { const e = entryOf(p); return !e || (e.kind !== 'dir' && !e.blocked) } // a search hit is a file the tree has not loaded
  const visible = (): string[] => [...(treeEl.current?.querySelectorAll<HTMLElement>('.fv-row[data-path]') ?? [])].map((b) => b.dataset.path!)
  /** A drag of a row (the whole selection when the row is part of one): onto the composer it inserts `@path` for each; with Option held (desktop, files on this computer) it is an OS drag out to Finder or another app. */
  const dragRow = (ev: React.DragEvent, path: string) => {
    const paths = dragSet(multi, path, isFile)
    if (!paths.length) { ev.preventDefault(); return }
    if (ev.altKey && filesHere && typeof window.desktop?.startFileDrag === 'function') { ev.preventDefault(); void window.desktop.startFileDrag(paths.length === 1 ? abs(paths[0]!) : paths.map(abs)).catch(() => {}); return }
    if (host) { ev.dataTransfer.setData('text/plain', paths.map(abs).join('\n')); ev.dataTransfer.effectAllowed = 'copy'; return } // outside the session: no @mention, just the paths
    ev.dataTransfer.setData('application/x-tabs-file', paths[0]!); ev.dataTransfer.setData('application/x-tabs-files', JSON.stringify(paths)); ev.dataTransfer.setData('text/plain', mentionText(paths)); ev.dataTransfer.effectAllowed = 'copy'
  }
  const pickRows = (to: string, mod: { shift: boolean; toggle: boolean }) => { const r = selectRow(visible(), multi, anchor.current, to, mod); anchor.current = r.anchor; setMulti(r.sel) }
  const onTreeKey = (ev: React.KeyboardEvent) => {
    const cur = (document.activeElement as HTMLElement | null)?.dataset?.path ?? null
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'a' && !(ev.target instanceof HTMLInputElement)) { ev.preventDefault(); const all = visible(); anchor.current = all[0] ?? null; setMulti(new Set(all)); return }
    if (ev.key === 'Escape' && multi.size) { ev.stopPropagation(); setMulti(new Set()); return }
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && cur) {
      const next = stepRow(visible(), cur, ev.key === 'ArrowDown' ? 1 : -1)
      if (!next) return
      ev.preventDefault()
      treeEl.current?.querySelector<HTMLElement>(`.fv-row[data-path="${CSS.escape(next)}"]`)?.focus()
      if (ev.shiftKey) { if (anchor.current === null) anchor.current = cur; const r = selectRow(visible(), multi, anchor.current, next, { shift: true, toggle: false }); setMulti(r.sel) } else if (multi.size) setMulti(new Set())
    }
  }
  const download = (e: FileEntry) => void viewApi.download(id, e.path).then((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = e.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000) }).catch((x) => void askConfirm({ title: t('Could not download'), body: errText(x), confirmLabel: t('OK') }))
  const here = filesHere && typeof window.desktop?.openInEditor === 'function'
  const listDir = async (dir: string): Promise<FileEntry[]> => { const n = nodes[dir]; return n && typeof n === 'object' && 'entries' in n ? n.entries : (await viewApi.files(id, dir, ignored)).entries }
  const goTo = async (e: FileEntry) => { if (e.kind !== 'dir') return pick(e.path); if (!(await leave())) return; setHidden(false); setSel(null); setOpen((o) => new Set(o).add(e.path)); if (!nodes[e.path]) void load(e.path) }
  const copy = (t: string) => void navigator.clipboard?.writeText(t).catch(() => {})
  const openMenu = (ev: React.MouseEvent, e: FileEntry) => {
    ev.preventDefault()
    const at = { x: ev.clientX, y: ev.clientY, e, copyable: false }
    if (e.kind === 'dir' || !filesHere) return setMenu(at)
    void canCopyFile(abs(e.path), true).then((copyable) => setMenu({ ...at, copyable })) // asked first: a real OS menu cannot gain a row once it is up
  }
  const menuItems = (e: FileEntry, copyable: boolean): MenuEntry[] => [
    ...(e.kind === 'dir' ? [] : [{ label: t('Open'), icon: 'file' as const, onSelect: () => void pick(e.path) }, ...(host ? [] : [{ label: t('Open in new tab'), icon: 'file' as const, onSelect: () => openFileTab(session, e.path, false) }])]),
    ...(e.kind !== 'dir' && isMarkdownName(e.name) ? [{ label: t('Open preview'), icon: 'eye' as const, onSelect: () => void pick(e.path, true) }] : []),
    ...(host ? [] : [{ label: multi.size > 1 && multi.has(e.path) ? t('Add {n} to chat', { n: multi.size }) : t('Add to chat'), icon: 'chat' as const, onSelect: () => emit('code-insert', { sessionId: id, text: multi.size > 1 && multi.has(e.path) ? mentionText([...multi].filter(isFile)) : `@${e.path}` }) }, 'sep' as const]),
    ...(copyable ? [{ label: t('Copy file'), icon: 'copy' as const, onSelect: () => void copyFile(abs(e.path)) }] : []),
    { label: t('Copy path'), icon: 'copy', onSelect: () => copy(e.path) },
    ...(host ? [] : [{ label: t('Copy mention'), icon: 'copy' as const, onSelect: () => copy(`@${e.path}`) }]),
    { label: t('Copy absolute path'), icon: 'copy', onSelect: () => copy(abs(e.path)) },
    ...(filesHere && typeof window.desktop?.revealPath === 'function' ? [{ label: t('Reveal in Finder'), icon: 'folder' as const, onSelect: () => void window.desktop.revealPath(abs(e.path)).catch(() => {}) }] : []),
    ...(here && e.kind !== 'dir' ? [{ label: t('Open in editor'), icon: 'code' as const, onSelect: () => void window.desktop.openInEditor(abs(e.path)).catch(() => {}) }, { label: t('Open (default app)'), icon: 'file' as const, onSelect: () => void window.desktop.openInEditor(abs(e.path), 'default').catch(() => {}) }] : []),
    ...(here ? [{ label: t('Open with'), icon: 'code' as const, sub: EDITORS.map((x) => ({ label: x.label, onSelect: () => void window.desktop.openInEditor(abs(e.path), x.id).catch(() => {}) })) }] : []),
    ...(e.kind !== 'dir' && !host ? ['sep' as const, { label: t('Download'), icon: 'arrowIn' as const, onSelect: () => download(e) }] : []),
  ]
  const treeMenu: MenuEntry[] = [
    { label: t('Show ignored'), checked: ignored, onSelect: () => setIgnored((v) => !v) },
    'sep',
    { label: t('Expand all'), icon: 'expand', disabled: busy, onSelect: () => void expandAll() },
    { label: t('Collapse all'), icon: 'collapse', onSelect: collapseAll },
    { label: t('Refresh'), icon: 'redo', onSelect: reloadAll },
    'sep',
    { label: t('Hide file tree'), icon: 'panel', onSelect: () => setHidden(true) },
  ]
  const rows = (dir: string, depth: number): ReactNode => {
    const n = nodes[dir]
    if (!n || n === 'loading') return depth === 0 ? <Skeleton lines={5} /> : <li className="fv-sub hint" style={{ paddingLeft: 12 + depth * 14 }}>{t('Loading…')}</li>
    if ('err' in n) return <li className="fv-sub"><Banner kind="error">{n.err}</Banner></li>
    if (n.entries.length === 0) return depth === 0 ? <EmptyState title={t('This folder is empty')} /> : <li className="fv-sub hint" style={{ paddingLeft: 12 + depth * 14 }}>{t('Empty')}</li>
    return <>
      {n.entries.map((e) => {
        const { tail, label } = e.kind === 'dir' ? flattenChain(e, nodes, open) : { tail: e.path, label: e.name }
        return (
        <li key={e.path}>
          <Button size="sm" variant="ghost" className="fv-row" data-path={e.path} data-kind={e.kind} data-ignored={e.ignored || undefined} data-selected={sel === e.path || undefined} data-multi={multi.has(e.path) || undefined} aria-selected={multi.size ? multi.has(e.path) : undefined} disabled={e.blocked}
            draggable={e.kind !== 'dir' && !e.blocked} onDragStart={(ev) => dragRow(ev, e.path)}
            onContextMenu={(ev) => openMenu(ev, e)}
            aria-expanded={e.kind === 'dir' ? open.has(e.path) : undefined} aria-current={sel === e.path ? 'true' : undefined} onClick={(ev) => { if (ev.shiftKey || ev.metaKey || ev.ctrlKey) { ev.preventDefault(); pickRows(e.path, { shift: ev.shiftKey, toggle: ev.metaKey || ev.ctrlKey }); return } if (multi.size) setMulti(new Set()); anchor.current = e.path; void toggle(e) }} onDoubleClick={e.kind === 'dir' || host ? undefined : () => openFileTab(session, e.path, false)} style={{ paddingLeft: 8 + depth * 14 }}>
            <span className="fv-chev" aria-hidden="true">{e.kind === 'dir' && <Icon name="chevron" size={12} />}</span>
            <Icon name={fileIcon(e)} size={14} />
            <span className="truncate">{label}</span>
            {e.blocked && <span className="hint">{t('hidden')}</span>}
          </Button>
          {e.kind === 'dir' && open.has(e.path) && <ul className="fv-list">{rows(tail, depth + 1)}</ul>}
        </li>
        )
      })}
      {n.truncated && <li className="fv-sub hint">{t('More entries than shown.')}</li>}
    </>
  }
  return (
    <div className="fv" data-testid="code-files" data-open={sel ? 'file' : 'tree'} data-tree={hidden ? 'hidden' : undefined}
      onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); setHidden(false); setTimeout(() => { search.current?.focus(); search.current?.select() }, 0) } }}>
      <div className="fv-tree" ref={treeEl} style={{ ['--fv-w' as string]: `${w}px` }} onKeyDown={onTreeKey}>
        <div className="fv-bar">
          {head ?? <strong className="truncate">{t('Files')}</strong>}
          <span className="grow" />
          <MenuTrigger label={t('File tree options')} items={treeMenu} align="end">{(p) => <Button {...p} size="sm" variant="ghost" icon="moreH" aria-label={t('File tree options')} tip={t('Options')} />}</MenuTrigger>
        </div>
        {!host && <div className="fv-search"><input ref={search} className="ui-field ui-input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search files')} aria-label={t('Search files')} spellCheck={false} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ('') } }} /></div>}
        {hits ? (
          <ul className="fv-list fv-root" aria-label={t('Matching files')}>
            {hits.length === 0 ? <li className="fv-sub hint">{t('No files match.')}</li> : hits.slice(0, 200).map((f) => (
              <li key={f}><Button size="sm" variant="ghost" className="fv-row" data-path={f} data-kind="file" data-selected={sel === f || undefined} data-multi={multi.has(f) || undefined} draggable onDragStart={(ev) => dragRow(ev, f)} onClick={(ev) => { if (ev.shiftKey || ev.metaKey || ev.ctrlKey) { ev.preventDefault(); pickRows(f, { shift: ev.shiftKey, toggle: ev.metaKey || ev.ctrlKey }); return } if (multi.size) setMulti(new Set()); anchor.current = f; void pick(f) }}><Icon name={fileIcon({ name: f, kind: 'file' })} size={14} /><span className="truncate" title={f}>{f}</span></Button></li>
            ))}
            {hits.length > 200 && <li className="fv-sub hint">{t('More matches available. Refine your search.')}</li>}
          </ul>
        ) : <ul className="fv-list fv-root" aria-label={t('Worktree files')}>{rows('', 0)}</ul>}
        <div className="fv-grip" role="separator" aria-orientation="vertical" aria-label={t('Resize the file tree')} aria-valuemin={160} aria-valuemax={560} aria-valuenow={w} tabIndex={0} onPointerDown={startResize}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-16) } else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(16) } }} />
      </div>
      {hidden && <Tip label={t('Show the file tree (Cmd+F searches it)')}><Button size="sm" variant="ghost" icon="panel" className="fv-show" aria-label={t('Show file tree')} onClick={() => setHidden(false)} /></Tip>}
      {sel ? <PreviewPane key={`${sel}:${pv}`} session={session} onList={listDir} onGo={(e) => void goTo(e)} path={sel} line={line} onDirty={onDirty} leaving={leaving} onBack={() => void leave().then((ok) => { if (ok) setSel(null) })} onCrumb={(dir) => void leave().then((ok) => { if (ok) { setSel(null); setOpen((o) => new Set(o).add(dir)); if (!nodes[dir]) void load(dir) } })} /> : <div className="fv-preview fv-empty"><EmptyState title={t('Pick a file')} desc={host ? t('Files in this folder open read only.') : t('Open a file, then Edit to change it. Saved into the session\'s folder.')} /></div>}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.e, menu.copyable)} onClose={() => setMenu(null)} label={menu.e.name} />}
    </div>
  )
}

/** The Files view: the session's worktree, or (desktop, server on this computer) a folder outside it that the owner approved, read only. The switcher in the header lists the approved folders and adds one with the native folder dialog. */
export default function FilesView(props: TabCtx) {
  const { session } = props
  const [folders, setFolders] = useState<HostFolder[]>([])
  const [at, setAt] = useState<string | null>(null) // the host folder shown; null = the worktree
  const [err, setErr] = useState<string | null>(null)
  const [canAdd, setCanAdd] = useState(false)
  const reload = useCallback(() => hostApi.list().then(setFolders, () => setFolders([])), [])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => { void isRemoteServer().then((r) => setCanAdd(!r && typeof window.desktop?.pickFolder === 'function')) }, [])
  const leaveOpen: LeaveFile = useRef(null)
  const show = async (to: string | null) => { if (to === at || !leaveOpen.current || (await leaveOpen.current())) setAt(to) }
  const cur = at ? folders.find((f) => f.id === at) : undefined
  useEffect(() => { if (at && folders.length && !cur) setAt(null) }, [at, cur, folders.length]) // a folder removed elsewhere: back to the worktree
  const add = async () => {
    setErr(null)
    const p = await window.desktop.pickFolder().catch(() => null)
    if (!p) return
    try { const f = await hostApi.add(p); await reload(); await show(f.id) } catch (e) { setErr(errText(e)) }
  }
  const remove = async (f: HostFolder) => {
    if (!(await askConfirm({ title: t('Stop showing {name}?', { name: f.label }), body: t('{path} is no longer readable from Tabs. Nothing on disk changes.', { path: f.path }), confirmLabel: t('Remove') }))) return
    await hostApi.remove(f.id).catch((e) => setErr(errText(e)))
    setAt(null); void reload()
  }
  const items: MenuEntry[] = [
    { label: t('Worktree'), icon: 'branch', onSelect: () => void show(null) },
    ...folders.map((f) => ({ label: f.label, icon: 'folder' as const, onSelect: () => void show(f.id) })),
    ...(canAdd ? ['sep' as const, { label: t('Add a folder…'), icon: 'plus' as const, onSelect: () => void add() }] : []),
    ...(cur ? [{ label: t('Remove {name}', { name: cur.label }), icon: 'x' as const, onSelect: () => void remove(cur) }] : []),
  ]
  const head = folders.length || canAdd
    ? <MenuTrigger label={t('Folder to show')} items={items}>{(p) => <Button {...p} size="sm" variant="ghost" icon="folder" className="fv-scope" title={cur?.path} data-testid="files-scope">{cur ? cur.label : t('Files')}</Button>}</MenuTrigger>
    : undefined
  const shown: TabCtx['session'] = cur ? { ...session, id: `${HOST}${cur.id}`, cwd: cur.path, machineId: undefined, live: false } : session
  return <>
    {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
    <FilesTree key={shown.id} {...props} session={shown} head={head} leaveOpen={leaveOpen} />
  </>
}
