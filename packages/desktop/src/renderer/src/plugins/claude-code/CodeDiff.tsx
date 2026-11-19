import type { CodeDiffFile } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { Banner, Button, Dialog, Segmented, Select, Skeleton } from '../../ui'
import { Combobox } from '../../ui/index'
import { usePoll } from '../coding/hooks'
import { codeApi, type UndoPlan } from './api'
import { parsePatch, statusWord } from './diffModel'

function FileDiff({ f, open }: { f: CodeDiffFile; open: boolean }) {
  const p = useMemo(() => parsePatch(f.patch), [f.patch])
  return (
    <details className="cd-file" open={open}>
      <summary><Icon name="chevron" size={12} /><span className="truncate cd-path" title={f.path}>{f.path}</span><span className={`cd-status ${f.status}`}>{statusWord(f.status)}</span>{!f.binary && !f.error && <span className="cd-count"><span className="cd-a">+{p.add}</span><span className="cd-d">−{p.del}</span></span>}</summary>
      {f.error ? <p className="error-text">{f.error}</p>
        : f.binary ? <p className="hint pad">Binary file.</p>
        : p.lines.length === 0 ? <p className="hint pad">No textual changes.</p>
        : <pre className="cd-patch" tabIndex={0}>{p.lines.map((l, i) => <div key={i} className={`cd-line ${l.kind}`}><span className="cd-no" aria-hidden="true">{l.no ?? ''}</span>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}{l.text}</div>)}{p.cut && <div className="cd-line meta">… more lines not shown</div>}</pre>}
    </details>
  )
}

type Mode = 'branch' | 'turn' | 'commits'
type Loaded = { base: string; files: CodeDiffFile[] }

function Files({ data, empty }: { data: Loaded; empty?: string }) {
  return (
    <>
      <p className="hint">{data.files.length === 0 ? empty ?? `No changes against ${data.base}.` : `${data.files.length} ${data.files.length === 1 ? 'file' : 'files'} against ${data.base}`}</p>
      <div className="cd-files">{data.files.map((f, i) => <FileDiff key={f.path} f={f} open={i === 0 || data.files.length <= 3} />)}</div>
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
export function CodeDiff({ id }: { id: string }) {
  const [mode, setMode] = useState<Mode>('branch')
  const [turn, setTurn] = useState<number | null>(null)
  const [commit, setCommit] = useState<string | null>(null)
  return (
    <div className="code-page cd" aria-label="Diff">
      <div className="cd-bar">
        <Segmented label="Show" value={mode} options={[{ value: 'branch', label: 'Branch' }, { value: 'turn', label: 'Turn' }, { value: 'commits', label: 'Commits' }]} onChange={(m) => setMode(m as Mode)} />
      </div>
      {mode === 'branch' && <View k={`b:${id}`} load={() => codeApi.diff(id)} />}
      {mode === 'turn' && <TurnPane id={id} turn={turn} setTurn={setTurn} />}
      {mode === 'commits' && <CommitsPane id={id} commit={commit} setCommit={setCommit} />}
    </div>
  )
}
