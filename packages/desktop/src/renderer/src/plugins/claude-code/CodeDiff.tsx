import type { CodeDiffFile, CodeSession } from '@boathouse/protocol'
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../../api'
import { Icon } from '../../components/icons'
import { loadHighlight } from '../../components/Markdown'
import { langOf } from '../../lib/fileReview'
import { openIn } from '../../lib/editorPref'
import { Banner, Button, Checkbox, Dialog, Segmented, Select, Skeleton } from '../../ui'
import { Combobox, SegmentedControl } from '../../ui/index'
import { useApp } from '../../context'
import { emit, on } from '../../lib/bus'
import { showToast } from '../../lib/toast'
import { usePoll } from '../coding/hooks'
import { FindBar } from '../docs/FindBar'
import { CommitSheet } from './tab/CommitSheet'
import { MediaPreview, mediaKind } from './tab/FileViews'
import { openFileTab } from './tab/fileTab'
import { takeDiffNav } from './tab/diffNav'
import { Marks, ReviewSelection } from './tab/ReviewSelection'
import { covers, useMarks } from './tab/reviewComments'
import { codeApi, type UndoPlan } from './api'
import './diff.css'
import { groupRepos, repoTree, buildTree, diffSummary, firstChangedLine, isTestFile, matchLines, parsePatch, patchHash, statusWord, toSplit, type DiffLine, type TreeNode } from './diffModel'
import { codeWrapDefault } from '../../lib/codeWrap'
import { onViewSetting } from './viewPrefs'
import { clock } from '../../lib/timeFormat'
import { t, localeTag } from '../../../../shared/i18n'

type Parsed = ReturnType<typeof parsePatch>
type Layout = 'stacked' | 'split'

/** A pull request review hangs its threads and pending comments under diff lines, and lets a line be picked for a new comment (plugins/pulls). Absent for a session's own diff. */
export interface LineExtra { render(path: string, l: DiffLine): ReactNode; pick?(path: string, l: DiffLine): void }
const ExtraCtx = createContext<LineExtra | null>(null)

/** A remembered viewer choice. localStorage can throw (private window, blocked data), so it is only ever a convenience. */
function usePref<T extends string>(key: string, def: T, ok: readonly T[]): [T, (v: T) => void] {
  // The remembered choice wins until the setting changes; with none, the Settings default (which can arrive after the first paint).
  const [v, setV] = useState<T | null>(() => { try { const s = localStorage.getItem(key); return ok.includes(s as T) ? (s as T) : null } catch { return null } })
  useEffect(() => onViewSetting((s) => { if (s.key === key) setV(null) }), [key])
  return [v ?? def, (n) => { setV(n); try { localStorage.setItem(key, n) } catch { /* not remembered */ } }]
}

/** The grammar chunk loads on first use; lines are plain until then. */
function useHl() {
  const [hl, setHl] = useState<typeof import('../../lib/highlight') | null>(null)
  useEffect(() => { void loadHighlight().then(setHl).catch(() => {}) }, [])
  return hl
}

/** Narrowest file column (px) that still reads side by side: measured on the column the patches sit in (the tree beside it is already out), the same width `.cd-split-in` needs. */
export const SPLIT_MIN = 640
const BODY_LINES = 400
const LINE_MAX = 600 // a minified line would stall the tokenizer
const mark = (k: DiffLine['kind']) => (k === 'add' ? '+' : k === 'del' ? '−' : ' ')
/** The row's own class. `ctx` and `empty` are global classes elsewhere (the context dial, the empty note), so a plain row carries none and a blank half has its own name. */
const rowClass = (k: DiffLine['kind'] | undefined) => (!k ? ' cd-blank' : k === 'ctx' ? '' : ` ${k}`)

function Body({ f, p, layout, hl, hits, cur }: { f: CodeDiffFile; p: Parsed; layout: Layout; hl: typeof import('../../lib/highlight') | null; hits: Set<number>; cur: number }) {
  const lang = langOf(f.path)
  const marks = useMarks()
  const marked = (l: DiffLine | undefined) => (l?.no !== undefined && covers(marks, f.path, l.no, l.kind === 'del') ? ' rc-mark' : '')
  // ponytail: each line is tokenised alone, so a comment or template string that spans lines loses its colour after line one; highlight whole sides if that matters.
  const code = (l: DiffLine): ReactNode => (hl && lang && l.text.length < LINE_MAX ? hl.highlightCode(lang, l.text) : null) ?? l.text
  // A new or deleted file has one side only: split would leave half of it blank, so it reads as the plain patch.
  const oneSide = f.status === 'A' || f.status === '?' || f.status === 'D'
  const rows = useMemo(() => (layout === 'split' && !oneSide ? toSplit(p.lines) : []), [layout, oneSide, p.lines])
  const ex = useContext(ExtraCtx)
  if (layout === 'stacked' || oneSide) {
    return <pre className="cd-patch" tabIndex={0}>{p.lines.map((l, i) => <Fragment key={i}><div data-l={i} data-no={l.no} data-k={l.kind} className={`cd-line${rowClass(l.kind)}${marked(l)}${hits.has(i) ? ' hit' : ''}${cur === i ? ' cur' : ''}`}>{ex?.pick && l.no !== undefined && l.kind !== 'hunk' && l.kind !== 'meta' && <Button size="sm" variant="ghost" className="cd-add" icon="plus" aria-label={`Comment on line ${l.no}`} onClick={() => ex.pick!(f.path, l)} />}<span className="cd-no" aria-hidden="true">{l.no ?? ''}</span>{l.kind === 'hunk' || l.kind === 'meta' ? l.text : <>{mark(l.kind)}{code(l)}</>}</div>{ex?.render(f.path, l)}</Fragment>)}{(p.cut || f.cut) && <div className="cd-line meta">… more lines not shown (partial patch)</div>}</pre>
  }
  const cell = (l: DiffLine | undefined) => <div className={`cd-cell${rowClass(l?.kind)}${marked(l)}`} data-no={l?.no} data-k={l?.kind}><span className="cd-no" aria-hidden="true">{l?.no ?? ''}</span><span className="cd-code">{l ? code(l) : ''}</span></div>
  return (
    <div className="cd-patch cd-split" tabIndex={0}>
      <div className="cd-split-in">
        {rows.map((r, i) => r.span ? <div key={i} className={`cd-line${rowClass(r.span.kind)}`}>{r.span.text}</div> : <Fragment key={i}><div className="cd-srow">{cell(r.left)}{cell(r.right)}</div>{ex && (r.right ?? r.left) && ex.render(f.path, (r.right ?? r.left)!)}</Fragment>)}
        {(p.cut || f.cut) && <div className="cd-line meta">{t('… more lines not shown (partial patch)')}</div>}
      </div>
    </div>
  )
}

/** The session's working folder, so a file row can open the real file in the owner's editor (empty until read, or when the desktop bridge is missing). */
const CwdCtx = createContext('')

function FileDiff({ f, p, open, onToggle, layout, hl, viewed, onViewed, hits, cur, sid, session, onFull }: { sid: string; session?: SessionRef; onFull?: () => Promise<void>; f: CodeDiffFile; p: Parsed; open: boolean; onToggle: () => void; layout: Layout; hl: typeof import('../../lib/highlight') | null; viewed: boolean; onViewed: (v: boolean) => void; hits: Set<number>; cur: number }) {
  const [copied, setCopied] = useState(false)
  const [fullBusy, setFullBusy] = useState(false)
  const cwd = useContext(CwdCtx)
  const [lim, setLim] = useState(BODY_LINES) // Expand all on a big diff must not draw every line of every file at once
  useEffect(() => { if (cur >= lim) setLim(cur + BODY_LINES) }, [cur]) // eslint-disable-line react-hooks/exhaustive-deps -- a Find hit past the window opens it
  const more = p.lines.length - lim
  const pv = more > 0 ? { ...p, lines: p.lines.slice(0, lim) } : p
  return (
    <section className="cd-file" data-path={f.path} data-open={open}>
      <div className="cd-headrow">
      <Button variant="ghost" className="cd-head" aria-expanded={open} onClick={onToggle}>
        <Icon name="chevron" size={12} /><span className="truncate cd-path" title={f.path}>{f.path}</span><span className={`cd-status ${f.status}`}>{statusWord(f.status)}</span>{!f.binary && !f.error && <span className="cd-count"><span className="cd-a">+{f.add ?? p.add}</span><span className="cd-d">−{f.del ?? p.del}</span></span>}{f.cut && <span className="cd-status">{t('partial')}</span>}
      </Button>
      <Button size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} aria-label={`Copy path ${f.path}`} tip="Copy path" onClick={() => void navigator.clipboard?.writeText(f.path).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})} />
      {session && f.status !== 'D' && <Button size="sm" variant="ghost" icon="file" aria-label={`Open file ${f.path}`} tip="Open file" onClick={() => openFileTab(session, f.path, false)} />}
      {f.cut && onFull && <Button size="sm" variant="ghost" loading={fullBusy} onClick={() => { setFullBusy(true); void onFull().finally(() => setFullBusy(false)) }}>{t('Load full patch')}</Button>}
      {cwd && f.status !== 'D' && <Button size="sm" variant="ghost" icon="code" aria-label={`Open ${f.path} in editor`} tip="Open in editor" onClick={() => void openIn(`${cwd.replace(/\/$/, '')}/${f.path}`, firstChangedLine(p.lines))} />}
      <Checkbox label={t('Viewed')} checked={viewed} onChange={onViewed} />
      </div>
      {open && (f.error ? <p className="error-text">{f.error}</p>
        : f.binary ? (mediaKind(f.path) === 'image' && f.status !== 'D' ? <div className="cd-img"><MediaPreview sessionId={sid} path={f.path} /></div> : <p className="hint pad">{t('Binary file.')}</p>)
        : p.lines.length === 0 ? <p className="hint pad">{t('No textual changes.')}</p>
        : <><Body f={f} p={pv} layout={layout} hl={hl} hits={hits} cur={cur} />{more > 0 && <Button size="sm" variant="ghost" onClick={() => setLim((n) => n + BODY_LINES)}>{t('Show {v0} more lines ({v1} left)', { v0: Math.min(more, BODY_LINES), v1: more.toLocaleString(localeTag()) })}</Button>}</>)}
    </section>
  )
}

type Mode = 'branch' | 'worktree' | 'turn' | 'commits'
type HT = { hideTests: boolean; setHideTests: (v: boolean) => void; layoutDef: Layout; session?: SessionRef; goto?: Goto }
type Loaded = { base: string; files: CodeDiffFile[] }
type SessionRef = Pick<CodeSession, 'id' | 'agentId' | 'title'>
type Goto = { path: string; n: number }

function TreeRows({ nodes, depth, stats, shut, toggleDir, pick, active }: { nodes: TreeNode[]; depth: number; stats: Map<string, { f: CodeDiffFile; p: Parsed }>; shut: Set<string>; toggleDir: (p: string) => void; pick: (p: string) => void; active: string | null }) {
  return (
    <>
      {nodes.map((n) => {
        const st = stats.get(n.path)
        const pad = { paddingLeft: 8 + depth * 12 }
        if (n.dir) {
          const closed = shut.has(n.path)
          return (
            <div key={n.path}>
              <Button variant="ghost" className="cd-tn dir" style={pad} aria-expanded={!closed} onClick={() => toggleDir(n.path)}><span className={`cd-chev${closed ? '' : ' open'}`}><Icon name="chevron" size={12} /></span><Icon name="folder" size={14} /><span className="truncate">{n.name}</span></Button>
              {!closed && <TreeRows nodes={n.children} depth={depth + 1} stats={stats} shut={shut} toggleDir={toggleDir} pick={pick} active={active} />}
            </div>
          )
        }
        return (
          <Button key={n.path} variant="ghost" className={`cd-tn file${active === n.path ? ' on' : ''}`} style={pad} title={n.path} onClick={() => pick(n.path)}>
            <span className={`cd-dot ${st?.f.status ?? 'M'}`} aria-hidden="true" /><span className="truncate">{n.name}</span>
            {st && !st.f.binary && <span className="cd-count"><span className="cd-a">+{st.p.add}</span><span className="cd-d">−{st.p.del}</span></span>}
          </Button>
        )
      })}
    </>
  )
}

type Viewed = Record<string, string>
const dirsOf = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => (n.dir ? [n.path, ...dirsOf(n.children)] : []))

function Files({ sid, data, empty, hideTests, setHideTests, layoutDef, session, goto, loadFile, noSelect }: { noSelect?: boolean; sid: string; data: Loaded; empty?: string; hideTests: boolean; setHideTests: (v: boolean) => void; layoutDef: Layout; session?: SessionRef; goto?: Goto; loadFile?: (path: string) => Promise<CodeDiffFile | undefined> }) {
  const [layout, setLayout] = usePref<Layout>('boathouse.diff.layout', layoutDef, ['stacked', 'split'])
  const [full, setFull] = useState<Record<string, CodeDiffFile>>({}) // files whose cut patch was read in full
  useEffect(() => setFull({}), [data])
  const [treeOn, setTreeOn] = usePref<'on' | 'off'>('boathouse.diff.tree', 'on', ['on', 'off'])
  const [treeW, setTreeW] = useState<number>(() => { try { return Math.max(140, Math.min(480, Number(localStorage.getItem('boathouse.diff.treeW')) || 200)) } catch { return 200 } })
  const hl = useHl()
  const groups = useMemo(() => groupRepos(data.files), [data.files]) // a multi-repository turn diff: files grouped by repository
  const files = useMemo(() => { const all = (groups?.files ?? data.files).map((f) => full[f.path] ?? f); return hideTests ? all.filter((f) => !isTestFile(f.path)) : all }, [data.files, groups, hideTests, full])
  const hidden = data.files.length - files.length // eslint-disable-line react-hooks/exhaustive-deps -- full only swaps patches
  const n = files.length
  const parsed = useMemo(() => files.map((f) => parsePatch(f.patch, full[f.path] ? 200_000 : undefined)), [files]) // eslint-disable-line react-hooks/exhaustive-deps
  const stats = useMemo(() => new Map(files.map((f, i) => [f.path, { f, p: parsed[i]! }])), [files, parsed])
  const tree = useMemo(() => (groups ? repoTree({ repos: groups.repos, files }) : buildTree(files.map((f) => f.path))), [files, groups])
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(n > 3 ? files.slice(1).map((f) => f.path) : []))
  const [shut, setShut] = useState<Set<string>>(() => new Set())
  const [active, setActive] = useState<string | null>(null)
  const viewKey = `boathouse.diff.viewed:${sid}`
  const [viewed, setViewedMap] = useState<Viewed>(() => { try { return JSON.parse(localStorage.getItem(viewKey) ?? '{}') as Viewed } catch { return {} } })
  const setViewed = (path: string, patch: string | undefined, on: boolean) => {
    setViewedMap((m) => { const x = { ...m }; if (on) x[path] = patchHash(patch); else delete x[path]; try { localStorage.setItem(viewKey, JSON.stringify(x)) } catch { /* not remembered */ } return x })
    if (on) setCollapsed((c) => new Set(c).add(path))
  }
  const body = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const filesEl = useRef<HTMLDivElement>(null)
  const findIn = useRef<HTMLInputElement>(null)
  const [find, setFind] = useState<string | null>(null) // null = bar closed
  const [fi, setFi] = useState(0)
  const [narrow, setNarrow] = useState(false) // two side-by-side columns need room: below SPLIT_MIN the diff is shown stacked, whatever was picked. Measured on the whole pane (tree + files): Split hides the tree, so the files get all of it
  useEffect(() => {
    const el = body.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setNarrow(e!.contentRect.width < SPLIT_MIN))
    ro.observe(el)
    return () => ro.disconnect()
  }, [n])
  // Find in diff: every changed line holding the text, in file order. Cmd/Ctrl+F inside the diff opens the bar.
  const matches = useMemo(() => (find ? files.flatMap((f, i) => matchLines(parsed[i]!.lines, find).map((l) => ({ path: f.path, l }))) : []), [find, files, parsed])
  const cur = matches.length ? matches[Math.min(fi, matches.length - 1)]! : null
  const hitsOf = (path: string) => new Set(matches.filter((m) => m.path === path).map((m) => m.l))
  useEffect(() => {
    if (!cur) return
    setCollapsed((c) => { if (!c.has(cur.path)) return c; const s = new Set(c); s.delete(cur.path); return s })
    requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(cur.path)}"] [data-l="${cur.l}"]`)?.scrollIntoView({ block: 'center' }))
  }, [cur?.path, cur?.l]) // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyF') { e.preventDefault(); setFind((q) => q ?? ''); requestAnimationFrame(() => findIn.current?.select()) }
  }
  const shown: Layout = narrow ? 'stacked' : layout
  const flip = (set: Set<string>, k: string) => { const s = new Set(set); if (!s.delete(k)) s.add(k); return s }
  const total = parsed.reduce((t, p) => ({ add: t.add + p.add, del: t.del + p.del }), { add: 0, del: 0 })
  const pick = (path: string) => {
    setActive(path)
    setCollapsed((c) => { const s = new Set(c); s.delete(path); return s })
    requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }
  const seenGoto = useRef(0)
  useEffect(() => { if (goto && goto.n !== seenGoto.current && files.some((f) => f.path === goto.path)) { seenGoto.current = goto.n; pick(goto.path) } }, [goto, files]) // eslint-disable-line react-hooks/exhaustive-deps -- a link into a file: scroll to it once the list has it
  const dragTree = (e: React.PointerEvent) => {
    const x0 = e.clientX, w0 = treeW
    const at = (x: number) => Math.max(140, Math.min(480, w0 + x - x0))
    const move = (m: PointerEvent) => setTreeW(at(m.clientX))
    const up = (u: PointerEvent) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); try { localStorage.setItem('boathouse.diff.treeW', String(at(u.clientX))) } catch { /* not remembered */ } }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  if (data.files.length === 0) return <p className="hint">{empty ?? `No changes against ${data.base}.`}</p>
  const allShut = collapsed.size >= n
  const allDirsShut = shut.size > 0
  return (
    <div ref={root} onKeyDown={onKey} style={{ '--cd-tree-w': `${treeW}px` } as React.CSSProperties}>
      <div className="cd-bar cd-sum">
        <Button size="sm" variant="ghost" icon="panel" aria-pressed={treeOn === 'on'} aria-label={treeOn === 'on' ? t('Hide file tree') : t('Show file tree')} tip={treeOn === 'on' ? 'Hide file tree' : 'Show file tree'} onClick={() => setTreeOn(treeOn === 'on' ? 'off' : 'on')} />
        <span className="hint cd-hint" data-testid="cd-summary" title={`${diffSummary(n, total.add, total.del)} against ${data.base}`}><span className="truncate">{n} {n === 1 ? 'file' : 'files'} ·</span><span className="cd-count"><span className="cd-a">+{total.add}</span><span className="cd-d">−{total.del}</span></span></span>
        <Button size="sm" variant="ghost" icon="search" aria-label={t('Find in diff')} tip="Find in diff" aria-pressed={find !== null} onClick={() => { setFind((q) => (q === null ? '' : null)); requestAnimationFrame(() => findIn.current?.focus()) }} />
        <Button size="sm" variant="ghost" onClick={() => setCollapsed(allShut ? new Set() : new Set(files.map((f) => f.path)))}>{allShut ? t('Expand all') : t('Collapse all')}</Button>
        <SegmentedControl label={t('Layout')} value={shown} options={[{ value: 'stacked', label: t('Stacked') }, { value: 'split', label: t('Split'), ...(narrow ? { disabled: true, tip: "Not enough room for side-by-side. Widen this pane or go full screen." } : {}) }]} onChange={(v) => setLayout(v as Layout)} />
      </div>
      {find !== null && <FindBar q={find} onQ={(v) => { setFind(v); setFi(0) }} count={matches.length} idx={Math.min(fi, Math.max(0, matches.length - 1))} onStep={(d) => setFi((i) => (matches.length ? (i + d + matches.length) % matches.length : 0))} onClose={() => setFind(null)} input={findIn} />}
      {hidden > 0 && <p className="hint cd-hidden">{n === 0 ? `Only test files changed: ${hidden} hidden.` : `${hidden} test ${hidden === 1 ? 'file' : 'files'} hidden.`} <Button size="sm" variant="ghost" onClick={() => setHideTests(false)}>{t('Show')}</Button></p>}
      {!noSelect && <ReviewSelection root={body} sid={sid} mode="diff" />}
      <div className="cd-main" ref={body}>
        {treeOn === 'on' && shown !== 'split' && n > 0 && (
          <nav className="cd-tree" aria-label={t('Changed files')}>
            <div className="cd-treebar"><Button size="sm" variant="ghost" onClick={() => setShut(allDirsShut ? new Set() : new Set(dirsOf(tree)))}>{allDirsShut ? t('Expand folders') : t('Collapse folders')}</Button></div>
            <TreeRows nodes={tree} depth={0} stats={stats} shut={shut} toggleDir={(p) => setShut((s) => flip(s, p))} pick={pick} active={active} />
            <div className="cd-grip" role="separator" aria-orientation="vertical" aria-label={t('Resize file tree')} onPointerDown={dragTree} />
          </nav>
        )}
        <div className="cd-files" ref={filesEl}>{files.map((f, i) => <Fragment key={f.path}>{groups && f.repo !== files[i - 1]?.repo && <h3 className="cd-repo">{f.repo}</h3>}<FileDiff f={f} p={parsed[i]!} open={!collapsed.has(f.path)} onToggle={() => setCollapsed((c) => flip(c, f.path))} layout={shown} hl={hl} viewed={viewed[f.path] === patchHash(f.patch)} onViewed={(v) => setViewed(f.path, f.patch, v)} sid={sid} session={session} onFull={loadFile ? async () => { const g = await loadFile(f.path); if (g) setFull((m) => ({ ...m, [f.path]: g })) } : undefined} hits={hitsOf(f.path)} cur={cur?.path === f.path ? cur.l : -1} /></Fragment>)}</div>
      </div>
    </div>
  )
}

/** A pull request's files in the same viewer (tree, find, split, viewed marks), with its review threads under the lines (plugins/pulls). `id` keys the viewed marks; give a new `key` when `files` changes. */
export function PrDiffFiles({ id, base, files, hideTests, setHideTests, extra, goto }: { goto?: Goto; id: string; base: string; files: CodeDiffFile[]; hideTests: boolean; setHideTests: (v: boolean) => void; extra: LineExtra }) {
  return <ExtraCtx.Provider value={extra}><Files sid={id} data={{ base, files }} hideTests={hideTests} setHideTests={setHideTests} layoutDef="stacked" noSelect goto={goto} empty={t('No changes.')} /></ExtraCtx.Provider>
}

/** One diff view: loads `load` again when `k` changes. */
function View({ sid, load, k, live, empty, hideTests, setHideTests, layoutDef, session, goto }: HT & { sid: string; load: (file?: string) => Promise<Loaded>; k: string; live: number; empty?: string }) {
  const { data, err, reload } = usePoll(() => load(), null, k)
  const seen = useRef(live)
  useEffect(() => { if (seen.current !== live) { seen.current = live; void reload() } }, [live, reload]) // the session changed: read again in place, so scroll and open files stay
  if (err) return <Banner kind="error" onRetry={() => void reload()}>{err}</Banner>
  if (!data) return <Skeleton lines={4} />
  return <Marks sid={sid}><Files sid={sid} data={data} empty={empty} hideTests={hideTests} setHideTests={setHideTests} layoutDef={layoutDef} session={session} goto={goto} loadFile={async (path) => (await load(path)).files[0]} /></Marks>
}

const when = (ms: number) => clock(ms)

type Opt = { value: string; label: string }
/** A Select, or a searchable Combobox from 9 options up. */
const Pick = ({ label, value, options, onChange }: { label: string; value: string; options: Opt[]; onChange: (v: string) => void }) =>
  options.length >= 9 ? <Combobox label={label} value={value} options={options} onChange={onChange} /> : <Select label={label} value={value} options={options} onChange={onChange} />

const List = ({ title, items }: { title: string; items: string[] }) => items.length === 0 ? null : (
  <div><p className="hint">{title}</p><ul className="cd-list">{items.slice(0, 30).map((f) => <li key={f} className="cd-path">{f}</li>)}{items.length > 30 && <li className="hint">{t('and {v0} more', { v0: items.length - 30 })}</li>}</ul></div>
)

/** The honest confirm: a dry run lists the exact files before anything is written. */
function UndoDialog({ id, kind, turn, onClose, onDone }: { id: string; kind: 'undo' | 'redo'; turn: number; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<UndoPlan | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { codeApi.undoPlan(id, kind, turn).then(setPlan, (e) => setErr(errText(e))) }, [id, kind, turn])
  const go = async () => {
    setBusy(true); setErr(null)
    try { await (kind === 'undo' ? codeApi.undoTurn(id, turn) : codeApi.redoTurn(id)); onDone() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  const word = `${kind === 'undo' ? 'Undo' : 'Redo'} turn ${turn}`
  const blocked = (plan?.conflicts?.length ?? 0) > 0
  const nothing = plan && !blocked && plan.restore.length + plan.remove.length === 0
  return (
    <Dialog title={`${word}?`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant={kind === 'undo' ? 'danger' : 'primary'} loading={busy} disabled={!plan || blocked || !!nothing} onClick={() => void go()}>{word}</Button></>}>
      {err && <Banner kind="error">{err}</Banner>}
      {!plan && !err && <Skeleton lines={3} />}
      {plan && (
        <div className="cd-undo">
          {blocked ? <p>{t('Nothing can be changed yet. These files are different from what this turn left, so undoing would lose your work:')}</p>
            : nothing ? <p>{t('There is nothing to change: the files already match.')}</p>
            : <p>{t('{v0} A copy of the files this changes is saved first, so it can be reversed with {v1}. Commits are not undone.', { v0: kind === 'undo' ? `Only the files turn ${turn} changed are touched; files it did not change are left alone.` : 'The files the undo restored go back to how the turn left them.', v1: kind === 'undo' ? 'Redo' : 'Undo' })}</p>}
          <List title={t('Blocked')} items={(plan.conflicts ?? []).map((c) => `${c.path} (${c.reason})`)} />
          <List title={kind === 'undo' ? t('Put back as before the turn') : t('Put back as the turn left them')} items={plan.restore} />
          <List title={kind === 'undo' ? t('Removed (created during the turn)') : t('Removed')} items={plan.remove} />
          <List title={t('Left alone')} items={plan.skipped.map((c) => `${c.path} (${c.reason})`)} />
          {plan.notes.map((n) => <p key={n} className="hint">{n}</p>)}
        </div>
      )}
    </Dialog>
  )
}

/** Turn mode: loaded only when opened, so Branch alone makes the same one request as before. */
function TurnPane({ id, turn, setTurn, ht, live, ws }: { id: string; turn: number | null; setTurn: (n: number | null) => void; ht: HT; live: number; ws: boolean }) {
  const [since, setSince] = useState<number | null>(null) // a run of turns: from the start of this one to the end of the selected one
  const [pulled, setPulled] = useState(false) // show the files a pull, merge or rebase brought in
  const [dlg, setDlg] = useState<'undo' | 'redo' | null>(null)
  const [rev, setRev] = useState(0) // bumped after an undo or redo so the list and the diff reload
  const cps = usePoll(() => codeApi.checkpoints(id), null, `${id}:${rev}`)
  const seen = useRef(live)
  useEffect(() => { if (seen.current !== live) { seen.current = live; void cps.reload() } }, [live, cps.reload]) // a new turn lands in the list
  const turns = useMemo(() => [...(cps.data?.turns ?? [])].sort((a, b) => b.turn - a.turn), [cps.data])
  const sel = turn !== null && turns.some((t) => t.turn === turn) ? turn : turns[0]?.turn ?? null
  const latest = cps.data?.latest ?? null
  const redo = cps.data?.redo ?? null // the newest undo that can still be reversed
  const undone = redo !== null && sel === redo.turn
  const from = since !== null && sel !== null && since < sel && turns.some((t) => t.turn === since) ? since : null
  const loadTurns = async (file?: string) => { // the server marks files that came in with a pull or merge: they are the turn's own only when shown on purpose
    const d = await (from !== null ? codeApi.turnsDiff(id, from, sel!, file, ws) : codeApi.turnDiff(id, sel!, file, ws))
    const hid = pulled ? 0 : d.files.filter((f) => f.brought).length
    return hid ? { base: `${d.base} · ${hid} pulled or merged ${hid === 1 ? 'file' : 'files'} hidden`, files: d.files.filter((f) => !f.brought) } : d
  }
  return (
    <>
      {turns.length > 0 && sel !== null && (
        <div className="cd-bar">
          <Pick label={t('Turn')} value={String(sel)} options={turns.map((t) => ({ value: String(t.turn), label: `Turn ${t.turn} · ${when(t.at)}${redo?.turn === t.turn ? ' · undone' : ''}` }))} onChange={(v) => setTurn(Number(v))} />
          {turns.some((t) => t.turn < sel) && <Pick label={t('Since')} value={from === null ? '' : String(from)} options={[{ value: '', label: t('This turn only') }, ...turns.filter((t) => t.turn < sel).map((t) => ({ value: String(t.turn), label: `From turn ${t.turn}` }))]} onChange={(v) => setSince(v === '' ? null : Number(v))} />}
          <Checkbox label={t('Show pulled and merged changes')} checked={pulled} onChange={setPulled} />
          {from === null && sel === latest && redo?.turn !== latest && <Button size="sm" variant="secondary" icon="reply" onClick={() => setDlg('undo')}>{t('Undo turn {sel}', { sel })}</Button>}
          {redo && <Button size="sm" variant="secondary" icon="redo" onClick={() => setDlg('redo')}>{t('Redo{v0}', { v0: redo.turn !== sel ? ` turn ${redo.turn}` : '' })}</Button>}
        </div>
      )}
      {cps.err ? <Banner kind="error" onRetry={() => void cps.reload()}>{cps.err}</Banner>
        : !cps.data ? <Skeleton lines={4} />
        : sel === null ? <p className="hint">{cps.data.none ?? t('No turns recorded yet. A turn is recorded each time the session finishes one.')}</p>
        : undone ? <Banner kind="info">{t('Turn {sel} is undone: its changes are not in the files now. Redo puts them back.', { sel })}</Banner>
        : <View sid={id} {...ht} live={live} k={`t:${id}:${sel}:${from}:${ws}:${pulled}:${rev}`} load={loadTurns} empty={from === null ? `Turn ${sel} changed no files.` : `Turns ${from} to ${sel} changed no files.`} />}
      {dlg && (sel !== null || dlg === 'redo') && <UndoDialog id={id} kind={dlg} turn={dlg === 'undo' ? sel! : redo?.turn ?? 0} onClose={() => setDlg(null)} onDone={() => { setDlg(null); setTurn(null); setRev((r) => r + 1) }} />}
    </>
  )
}

function CommitsPane({ id, repo, commit, setCommit, ht, live }: { id: string; repo: string; commit: string | null; setCommit: (s: string) => void; ht: HT; live: number }) {
  const cms = usePoll(() => codeApi.commits(id, repo), null, `${id}:${repo}`)
  const seen = useRef(live)
  useEffect(() => { if (seen.current !== live) { seen.current = live; void cms.reload() } }, [live, cms.reload])
  const commits = cms.data?.commits ?? []
  const hit = commit ? commits.find((c) => c.sha.startsWith(commit))?.sha : undefined // a link may carry an abbreviated sha
  const sel = hit ?? commit ?? commits[0]?.sha ?? null // a sha outside the branch's list (an older commit, a link) is read as it is
  const options = commits.map((c) => ({ value: c.sha, label: `${c.sha.slice(0, 7)} ${c.subject}`.slice(0, 80) }))
  return (
    <>
      {sel !== null && <div className="cd-bar"><Pick label={t('Commit')} value={sel} options={hit || !commit ? options : [{ value: commit, label: `${commit.slice(0, 7)} (not on this branch)` }, ...options]} onChange={setCommit} /></div>}
      {cms.err ? <Banner kind="error" onRetry={() => void cms.reload()}>{cms.err}</Banner>
        : !cms.data ? <Skeleton lines={4} />
        : sel === null ? <p className="hint">{t('No commits on this branch yet.')}</p>
        : <View sid={id} {...ht} live={live} k={`c:${id}:${sel}:${repo}`} load={(file) => codeApi.commitDiff(id, sel, file, repo)} empty={t('This commit changed no files.')} />}
    </>
  )
}

/** A task's diff, read-only, in the side viewer: the whole branch against a base (default: where it started; any local or remote branch can be picked), only the uncommitted work, one turn (checkpoint to checkpoint, with Undo turn), or one commit. */
export function CodeDiff({ id, title, agentId }: { id: string; title?: string; agentId?: string }) {
  const { toast } = useApp()
  const [mode, setMode] = useState<Mode>('branch')
  const [sheet, setSheet] = useState(false)
  const [rev, setRev] = useState(0) // bumped after a commit or Refresh so the branch diff is read again
  const [turn, setTurn] = useState<number | null>(null)
  const [commit, setCommit] = useState<string | null>(null)
  const [base, setBase] = useState('') // '' = the base the task started from
  const [refs, setRefs] = useState<string[]>([])
  const [repo, setRepo] = useState('') // multi-repository session: which repository Branch, Uncommitted and Commits read ('' = the session's own); Turn shows them all, grouped
  const [repos, setRepos] = useState<{ name: string; cwd: string; primary?: true }[]>([])
  const repoQ = repos.length > 1 ? repo || (repos.find((r) => r.primary) ?? repos[0]!).name : '' // '' = one repository: nothing to pick
  const other = mode !== 'turn' && repoQ !== '' && !repos.find((r) => r.name === repoQ)?.primary // not the session's own folder: its files are outside the session cwd
  useEffect(() => { setRefs([]); setBase('') }, [repoQ])
  useEffect(() => { void codeApi.sessionRepos(id).then((r) => setRepos(r.repos.filter((x) => !x.submodule)), () => {}) }, [id, rev])
  const [goto, setGoto] = useState<Goto | undefined>()
  const [dflt, setDflt] = useState<Record<string, unknown>>({}) // Settings > Diffs & terminal: what the toolbar starts with
  useEffect(() => { void api.settings().then((s) => setDflt(s.plugins?.['claude-code'] ?? {})).catch(() => {}) }, [])
  useEffect(() => onViewSetting((s) => setDflt((d) => ({ ...d, [s.setting]: s.value }))), [])
  useEffect(() => { // a sha link or an Open diff button hands a place over, possibly before this view mounted (diffNav.ts)
    const take = () => { const nv = takeDiffNav(id); if (!nv) return; setMode(nv.mode); setTurn(nv.turn ?? null); setCommit(nv.sha ?? null); if (nv.path) setGoto({ path: nv.path, n: Date.now() }) }
    take()
    return on('code:open-diff', (d) => { if ((d as { sessionId?: string } | undefined)?.sessionId === id) take() })
  }, [id])
  const [wrap, setWrap] = usePref<'on' | 'off'>('boathouse.diff.wrap', dflt.diffWrap === true || codeWrapDefault() ? 'on' : 'off', ['on', 'off'])
  const [ws, setWs] = usePref<'on' | 'off'>('boathouse.diff.ignoreWs', dflt.diffIgnoreWs === true ? 'on' : 'off', ['on', 'off'])
  const [ctxN, setCtxN] = usePref<'3' | '10' | '25' | '100'>('boathouse.diff.context', (['10', '25', '100'] as const).find((x) => x === dflt.diffContext) ?? '3', ['3', '10', '25', '100'])
  const [cb, setCb] = usePref<'on' | 'off'>('boathouse.diff.colorblind', dflt.diffColorblind === true ? 'on' : 'off', ['on', 'off'])
  const [hideT, setHideT] = usePref<'on' | 'off'>('boathouse.diff.hideTests', dflt.diffHideTests === true ? 'on' : 'off', ['on', 'off'])
  const ht: HT = { hideTests: hideT === 'on', setHideTests: (v) => setHideT(v ? 'on' : 'off'), layoutDef: dflt.diffLayout === 'split' ? 'split' : 'stacked', session: title !== undefined && !other ? { id, agentId: agentId as CodeSession['agentId'], title } : undefined, goto }
  useEffect(() => { if (mode === 'branch' && refs.length === 0) void codeApi.refs(id, repoQ).then((r) => setRefs(r.refs), () => {}) }, [mode, id, refs.length, repoQ])
  const [live, setLive] = useState(0) // bumped (debounced) by the session's code:update, so the open diff and turn list follow the agent
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = on('code:update', (d) => { if ((d as { sessionId?: string } | undefined)?.sessionId !== id) return; clearTimeout(t); t = setTimeout(() => setLive((n) => n + 1), 1000) })
    return () => { off(); clearTimeout(t) }
  }, [id])
  const opts = { ws: ws === 'on', ctx: ctxN === '3' ? undefined : Number(ctxN), ...(repoQ ? { repo: repoQ } : {}) }
  const git = mode === 'branch' || mode === 'worktree'
  const [cwd, setCwd] = useState('')
  useEffect(() => { if (typeof window.desktop?.openInEditor === 'function') void codeApi.session(id).then((s) => setCwd(s.cwd), () => {}) }, [id])
  return (
    <CwdCtx.Provider value={other ? repos.find((r) => r.name === repoQ)?.cwd ?? '' : cwd}>
    <div className={`code-page cd${wrap === 'on' ? ' cd-wrap' : ''}${cb === 'on' ? ' cd-cb' : ''}`} aria-label={t('Diff')}>
      <div className="cd-bar">
        <Segmented label={t('Show')} value={mode} options={[{ value: 'branch', label: t('Branch') }, { value: 'worktree', label: t('Uncommitted') }, { value: 'turn', label: t('Turn') }, { value: 'commits', label: t('Commits') }]} onChange={(m) => setMode(m as Mode)} />
        {repos.length > 1 && (mode === 'turn' ? <span className="hint">{t('All repositories')}</span> : <Pick label={t('Repository')} value={repoQ} options={repos.map((r) => ({ value: r.name, label: r.name }))} onChange={(v) => { setRepo(v); setCommit(null) }} />)}
        {mode === 'branch' && refs.length > 0 && <Pick label={t('Compare against')} value={base} options={[{ value: '', label: t('Task base') }, ...refs.map((r) => ({ value: r, label: r }))]} onChange={setBase} />}
        <span className="grow" />
        {git && <Button size="sm" variant="ghost" icon="redo" aria-label={t('Refresh diff')} tip="Refresh" onClick={() => setRev((r) => r + 1)} />}
        {title !== undefined && <Button size="sm" variant="secondary" icon="branch" data-testid="cd-commit" onClick={() => setSheet(true)}>{t('Commit…')}</Button>}
      </div>
      <div className="cd-bar cd-opts" role="group" aria-label={t('Diff options')}>
        <Checkbox label={t('Wrap lines')} checked={wrap === 'on'} onChange={(v) => setWrap(v ? 'on' : 'off')} />
        <Checkbox label={t('Hide whitespace')} checked={ws === 'on'} onChange={(v) => setWs(v ? 'on' : 'off')} />
        <Checkbox label={t('Hide test files')} checked={ht.hideTests} onChange={ht.setHideTests} />
        <Checkbox label={t('Colour-blind colours')} checked={cb === 'on'} onChange={(v) => setCb(v ? 'on' : 'off')} />
        {git && <Select label={t('Context lines')} value={ctxN} options={[{ value: '3', label: t('3 lines') }, { value: '10', label: t('10 lines') }, { value: '25', label: t('25 lines') }, { value: '100', label: t('100 lines') }]} onChange={(v) => setCtxN(v as typeof ctxN)} />}
      </div>
      {sheet && title !== undefined && <CommitSheet id={id} title={title} onClose={() => setSheet(false)} onDone={(text, _ok, url) => { if (url) showToast(text, { action: { label: t('Open PR'), run: () => void window.desktop.openExternal(url) } }); else toast(text); setRev((r) => r + 1); emit('code:update', { sessionId: id }) }} />}
      {mode === 'branch' && <View sid={id} {...ht} live={live} k={`b:${id}:${rev}:${base}:${ws}:${ctxN}:${repoQ}`} load={(file) => codeApi.diff(id, { ...(base ? { base } : {}), ...opts, ...(file ? { file } : {}) })} />}
      {mode === 'worktree' && <View sid={id} {...ht} live={live} k={`w:${id}:${rev}:${ws}:${ctxN}:${repoQ}`} load={(file) => codeApi.diff(id, { scope: 'worktree', ...opts, ...(file ? { file } : {}) })} empty={t('No uncommitted changes.')} />}
      {mode === 'turn' && <TurnPane id={id} turn={turn} setTurn={setTurn} ht={ht} live={live} ws={opts.ws} />}
      {mode === 'commits' && <CommitsPane id={id} repo={repoQ} commit={commit} setCommit={setCommit} ht={ht} live={live} />}
    </div>
    </CwdCtx.Provider>
  )
}
