import type { CodeDiffFile } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { loadHighlight } from '../../components/Markdown'
import { langOf } from '../../lib/fileReview'
import { Banner, Button, Dialog, Segmented, Select, Skeleton } from '../../ui'
import { Combobox, SegmentedControl } from '../../ui/index'
import { useApp } from '../../context'
import { emit } from '../../lib/bus'
import { usePoll } from '../coding/hooks'
import { CommitSheet } from './tab/CommitSheet'
import { codeApi, type UndoPlan } from './api'
import './diff.css'
import { buildTree, diffSummary, parsePatch, statusWord, toSplit, type DiffLine, type TreeNode } from './diffModel'

type Parsed = ReturnType<typeof parsePatch>
type Layout = 'stacked' | 'split'

/** A remembered viewer choice. localStorage can throw (private window, blocked data), so it is only ever a convenience. */
function usePref<T extends string>(key: string, def: T, ok: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(key); return ok.includes(s as T) ? (s as T) : def } catch { return def } })
  return [v, (n) => { setV(n); try { localStorage.setItem(key, n) } catch { /* not remembered */ } }]
}

/** The grammar chunk loads on first use; lines are plain until then. */
function useHl() {
  const [hl, setHl] = useState<typeof import('../../lib/highlight') | null>(null)
  useEffect(() => { void loadHighlight().then(setHl).catch(() => {}) }, [])
  return hl
}

/** Narrowest file column (px) that still reads side by side: measured on the column the patches sit in (the tree beside it is already out), the same width `.cd-split-in` needs. */
export const SPLIT_MIN = 640
const LINE_MAX = 600 // a minified line would stall the tokenizer
const mark = (k: DiffLine['kind']) => (k === 'add' ? '+' : k === 'del' ? '−' : ' ')

function Body({ f, p, layout, hl }: { f: CodeDiffFile; p: Parsed; layout: Layout; hl: typeof import('../../lib/highlight') | null }) {
  const lang = langOf(f.path)
  // ponytail: each line is tokenised alone, so a comment or template string that spans lines loses its colour after line one; highlight whole sides if that matters.
  const code = (l: DiffLine): ReactNode => (hl && lang && l.text.length < LINE_MAX ? hl.highlightCode(lang, l.text) : null) ?? l.text
  // A new or deleted file has one side only: split would leave half of it blank, so it reads as the plain patch.
  const oneSide = f.status === 'A' || f.status === '?' || f.status === 'D'
  const rows = useMemo(() => (layout === 'split' && !oneSide ? toSplit(p.lines) : []), [layout, oneSide, p.lines])
  if (layout === 'stacked' || oneSide) {
    return <pre className="cd-patch" tabIndex={0}>{p.lines.map((l, i) => <div key={i} className={`cd-line ${l.kind}`}><span className="cd-no" aria-hidden="true">{l.no ?? ''}</span>{l.kind === 'hunk' || l.kind === 'meta' ? l.text : <>{mark(l.kind)}{code(l)}</>}</div>)}{p.cut && <div className="cd-line meta">… more lines not shown</div>}</pre>
  }
  const cell = (l: DiffLine | undefined) => <div className={`cd-cell ${l?.kind ?? 'empty'}`}><span className="cd-no" aria-hidden="true">{l?.no ?? ''}</span><span className="cd-code">{l ? code(l) : ''}</span></div>
  return (
    <div className="cd-patch cd-split" tabIndex={0}>
      <div className="cd-split-in">
        {rows.map((r, i) => r.span ? <div key={i} className={`cd-line ${r.span.kind}`}>{r.span.text}</div> : <div key={i} className="cd-srow">{cell(r.left)}{cell(r.right)}</div>)}
        {p.cut && <div className="cd-line meta">… more lines not shown</div>}
      </div>
    </div>
  )
}

function FileDiff({ f, p, open, onToggle, layout, hl }: { f: CodeDiffFile; p: Parsed; open: boolean; onToggle: () => void; layout: Layout; hl: typeof import('../../lib/highlight') | null }) {
  return (
    <section className="cd-file" data-path={f.path} data-open={open}>
      <Button variant="ghost" className="cd-head" aria-expanded={open} onClick={onToggle}>
        <Icon name="chevron" size={12} /><span className="truncate cd-path" title={f.path}>{f.path}</span><span className={`cd-status ${f.status}`}>{statusWord(f.status)}</span>{!f.binary && !f.error && <span className="cd-count"><span className="cd-a">+{p.add}</span><span className="cd-d">−{p.del}</span></span>}
      </Button>
      {open && (f.error ? <p className="error-text">{f.error}</p>
        : f.binary ? <p className="hint pad">Binary file.</p>
        : p.lines.length === 0 ? <p className="hint pad">No textual changes.</p>
        : <Body f={f} p={p} layout={layout} hl={hl} />)}
    </section>
  )
}

type Mode = 'branch' | 'turn' | 'commits'
type Loaded = { base: string; files: CodeDiffFile[] }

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

function Files({ data, empty }: { data: Loaded; empty?: string }) {
  const [layout, setLayout] = usePref<Layout>('boathouse.diff.layout', 'stacked', ['stacked', 'split'])
  const [treeOn, setTreeOn] = usePref<'on' | 'off'>('boathouse.diff.tree', 'on', ['on', 'off'])
  const hl = useHl()
  const n = data.files.length
  const parsed = useMemo(() => data.files.map((f) => parsePatch(f.patch)), [data.files])
  const stats = useMemo(() => new Map(data.files.map((f, i) => [f.path, { f, p: parsed[i]! }])), [data.files, parsed])
  const tree = useMemo(() => buildTree(data.files.map((f) => f.path)), [data.files])
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(n > 3 ? data.files.slice(1).map((f) => f.path) : []))
  const [shut, setShut] = useState<Set<string>>(() => new Set())
  const [active, setActive] = useState<string | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const filesEl = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false) // two side-by-side columns need room: below SPLIT_MIN the diff is shown stacked, whatever was picked. Measured on the whole pane (tree + files): Split hides the tree, so the files get all of it
  useEffect(() => {
    const el = body.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setNarrow(e!.contentRect.width < SPLIT_MIN))
    ro.observe(el)
    return () => ro.disconnect()
  }, [n])
  const shown: Layout = narrow ? 'stacked' : layout
  const flip = (set: Set<string>, k: string) => { const s = new Set(set); if (!s.delete(k)) s.add(k); return s }
  const total = parsed.reduce((t, p) => ({ add: t.add + p.add, del: t.del + p.del }), { add: 0, del: 0 })
  const pick = (path: string) => {
    setActive(path)
    setCollapsed((c) => { const s = new Set(c); s.delete(path); return s })
    requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }
  if (n === 0) return <p className="hint">{empty ?? `No changes against ${data.base}.`}</p>
  const allShut = collapsed.size >= n
  return (
    <>
      <div className="cd-bar cd-sum">
        <Button size="sm" variant="ghost" icon="panel" aria-pressed={treeOn === 'on'} aria-label={treeOn === 'on' ? 'Hide file tree' : 'Show file tree'} tip={treeOn === 'on' ? 'Hide file tree' : 'Show file tree'} onClick={() => setTreeOn(treeOn === 'on' ? 'off' : 'on')} />
        <span className="hint cd-hint" data-testid="cd-summary" title={`${diffSummary(n, total.add, total.del)} against ${data.base}`}><span className="truncate">{n} {n === 1 ? 'file' : 'files'} ·</span><span className="cd-count"><span className="cd-a">+{total.add}</span><span className="cd-d">−{total.del}</span></span></span>
        <Button size="sm" variant="ghost" onClick={() => setCollapsed(allShut ? new Set() : new Set(data.files.map((f) => f.path)))}>{allShut ? 'Expand all' : 'Collapse all'}</Button>
        <SegmentedControl label="Layout" value={shown} options={[{ value: 'stacked', label: 'Stacked' }, { value: 'split', label: 'Split', ...(narrow ? { disabled: true, tip: "Not enough room for side-by-side. Widen this pane or go full screen." } : {}) }]} onChange={(v) => setLayout(v as Layout)} />
      </div>
      <div className="cd-main" ref={body}>
        {treeOn === 'on' && shown !== 'split' && <nav className="cd-tree" aria-label="Changed files"><TreeRows nodes={tree} depth={0} stats={stats} shut={shut} toggleDir={(p) => setShut((s) => flip(s, p))} pick={pick} active={active} /></nav>}
        <div className="cd-files" ref={filesEl}>{data.files.map((f, i) => <FileDiff key={f.path} f={f} p={parsed[i]!} open={!collapsed.has(f.path)} onToggle={() => setCollapsed((c) => flip(c, f.path))} layout={shown} hl={hl} />)}</div>
      </div>
    </>
  )
}

/** One diff view: loads `load` again when `k` changes. */
function View({ load, k, empty }: { load: () => Promise<Loaded>; k: string; empty?: string }) {
  const { data, err, reload } = usePoll(load, null, k)
  if (err) return <Banner kind="error" onRetry={() => void reload()}>{err}</Banner>
  if (!data) return <Skeleton lines={4} />
  return <Files data={data} empty={empty} />
}

const when = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

type Opt = { value: string; label: string }
/** A Select, or a searchable Combobox from 9 options up. */
const Pick = ({ label, value, options, onChange }: { label: string; value: string; options: Opt[]; onChange: (v: string) => void }) =>
  options.length >= 9 ? <Combobox label={label} value={value} options={options} onChange={onChange} /> : <Select label={label} value={value} options={options} onChange={onChange} />

const List = ({ title, items }: { title: string; items: string[] }) => items.length === 0 ? null : (
  <div><p className="hint">{title}</p><ul className="cd-list">{items.slice(0, 30).map((f) => <li key={f} className="cd-path">{f}</li>)}{items.length > 30 && <li className="hint">and {items.length - 30} more</li>}</ul></div>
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
    <Dialog title={`${word}?`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant={kind === 'undo' ? 'danger' : 'primary'} loading={busy} disabled={!plan || blocked || !!nothing} onClick={() => void go()}>{word}</Button></>}>
      {err && <Banner kind="error">{err}</Banner>}
      {!plan && !err && <Skeleton lines={3} />}
      {plan && (
        <div className="cd-undo">
          {blocked ? <p>Nothing can be changed yet. These files are different from what this turn left, so undoing would lose your work:</p>
            : nothing ? <p>There is nothing to change: the files already match.</p>
            : <p>{kind === 'undo' ? `Only the files turn ${turn} changed are touched; files it did not change are left alone.` : 'The files the undo restored go back to how the turn left them.'} A copy of the files this changes is saved first, so it can be reversed with {kind === 'undo' ? 'Redo' : 'Undo'}. Commits are not undone.</p>}
          <List title="Blocked" items={(plan.conflicts ?? []).map((c) => `${c.path} (${c.reason})`)} />
          <List title={kind === 'undo' ? 'Put back as before the turn' : 'Put back as the turn left them'} items={plan.restore} />
          <List title={kind === 'undo' ? 'Removed (created during the turn)' : 'Removed'} items={plan.remove} />
          <List title="Left alone" items={plan.skipped.map((c) => `${c.path} (${c.reason})`)} />
          {plan.notes.map((n) => <p key={n} className="hint">{n}</p>)}
        </div>
      )}
    </Dialog>
  )
}

/** Turn mode: loaded only when opened, so Branch alone makes the same one request as before. */
function TurnPane({ id, turn, setTurn }: { id: string; turn: number | null; setTurn: (n: number | null) => void }) {
  const [dlg, setDlg] = useState<'undo' | 'redo' | null>(null)
  const [rev, setRev] = useState(0) // bumped after an undo or redo so the list and the diff reload
  const cps = usePoll(() => codeApi.checkpoints(id), null, `${id}:${rev}`)
  const turns = useMemo(() => [...(cps.data?.turns ?? [])].sort((a, b) => b.turn - a.turn), [cps.data])
  const sel = turn !== null && turns.some((t) => t.turn === turn) ? turn : turns[0]?.turn ?? null
  const latest = cps.data?.latest ?? null
  const redo = cps.data?.redo ?? null // the newest undo that can still be reversed
  const undone = redo !== null && sel === redo.turn
  return (
    <>
      {turns.length > 0 && sel !== null && (
        <div className="cd-bar">
          <Pick label="Turn" value={String(sel)} options={turns.map((t) => ({ value: String(t.turn), label: `Turn ${t.turn} · ${when(t.at)}${redo?.turn === t.turn ? ' · undone' : ''}` }))} onChange={(v) => setTurn(Number(v))} />
          {sel === latest && redo?.turn !== latest && <Button size="sm" variant="secondary" icon="reply" onClick={() => setDlg('undo')}>Undo turn {sel}</Button>}
          {redo && <Button size="sm" variant="secondary" icon="redo" onClick={() => setDlg('redo')}>Redo{redo.turn !== sel ? ` turn ${redo.turn}` : ''}</Button>}
        </div>
      )}
      {cps.err ? <Banner kind="error" onRetry={() => void cps.reload()}>{cps.err}</Banner>
        : !cps.data ? <Skeleton lines={4} />
        : sel === null ? <p className="hint">{cps.data.none ?? 'No turns recorded yet. A turn is recorded each time the session finishes one.'}</p>
        : undone ? <Banner kind="info">Turn {sel} is undone: its changes are not in the files now. Redo puts them back.</Banner>
        : <View k={`t:${id}:${sel}:${rev}`} load={() => codeApi.turnDiff(id, sel)} empty={`Turn ${sel} changed no files.`} />}
      {dlg && (sel !== null || dlg === 'redo') && <UndoDialog id={id} kind={dlg} turn={dlg === 'undo' ? sel! : redo?.turn ?? 0} onClose={() => setDlg(null)} onDone={() => { setDlg(null); setTurn(null); setRev((r) => r + 1) }} />}
    </>
  )
}

function CommitsPane({ id, commit, setCommit }: { id: string; commit: string | null; setCommit: (s: string) => void }) {
  const cms = usePoll(() => codeApi.commits(id), null, id)
  const commits = cms.data?.commits ?? []
  const sel = commit && commits.some((c) => c.sha === commit) ? commit : commits[0]?.sha ?? null
  return (
    <>
      {sel !== null && <div className="cd-bar"><Pick label="Commit" value={sel} options={commits.map((c) => ({ value: c.sha, label: `${c.sha.slice(0, 7)} ${c.subject}`.slice(0, 80) }))} onChange={setCommit} /></div>}
      {cms.err ? <Banner kind="error" onRetry={() => void cms.reload()}>{cms.err}</Banner>
        : !cms.data ? <Skeleton lines={4} />
        : sel === null ? <p className="hint">No commits on this branch yet.</p>
        : <View k={`c:${id}:${sel}`} load={() => codeApi.commitDiff(id, sel)} empty="This commit changed no files." />}
    </>
  )
}

/** A task's diff, read-only, in the side viewer: the whole branch against its base (default), one turn (checkpoint to checkpoint, with Undo turn), or one commit. */
export function CodeDiff({ id, title }: { id: string; title?: string }) {
  const { toast } = useApp()
  const [mode, setMode] = useState<Mode>('branch')
  const [sheet, setSheet] = useState(false)
  const [rev, setRev] = useState(0) // bumped after a commit so the branch diff is read again
  const [turn, setTurn] = useState<number | null>(null)
  const [commit, setCommit] = useState<string | null>(null)
  return (
    <div className="code-page cd" aria-label="Diff">
      <div className="cd-bar">
        <Segmented label="Show" value={mode} options={[{ value: 'branch', label: 'Branch' }, { value: 'turn', label: 'Turn' }, { value: 'commits', label: 'Commits' }]} onChange={(m) => setMode(m as Mode)} />
        {title !== undefined && <><span className="grow" /><Button size="sm" variant="secondary" icon="branch" data-testid="cd-commit" onClick={() => setSheet(true)}>Commit…</Button></>}
      </div>
      {sheet && title !== undefined && <CommitSheet id={id} title={title} onClose={() => setSheet(false)} onDone={(text) => { toast(text); setRev((r) => r + 1); emit('code:update', { sessionId: id }) }} />}
      {mode === 'branch' && <View k={`b:${id}:${rev}`} load={() => codeApi.diff(id)} />}
      {mode === 'turn' && <TurnPane id={id} turn={turn} setTurn={setTurn} />}
      {mode === 'commits' && <CommitsPane id={id} commit={commit} setCommit={setCommit} />}
    </div>
  )
}
