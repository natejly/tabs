import type { CodeDiffFile } from '@boathouse/protocol'
import { useMemo, useState } from 'react'
import { errText } from '../../api'
import { Banner, Button, Dialog, Segmented, Select, Skeleton } from '../../ui'
import { usePoll } from '../coding/hooks'
import { codeApi } from './api'
import { parsePatch, statusWord } from './diffModel'

function FileDiff({ f, open }: { f: CodeDiffFile; open: boolean }) {
  const p = useMemo(() => parsePatch(f.patch), [f.patch])
  return (
    <details className="cd-file" open={open}>
      <summary><span className="truncate cd-path" title={f.path}>{f.path}</span><span className="hint">{statusWord(f.status)}</span>{!f.binary && !f.error && <span className="cd-count"><span className="cd-a">+{p.add}</span> <span className="cd-d">−{p.del}</span></span>}</summary>
      {f.error ? <p className="error-text">{f.error}</p>
        : f.binary ? <p className="hint pad">Binary file.</p>
        : p.lines.length === 0 ? <p className="hint pad">No textual changes.</p>
        : <pre className="cd-patch" tabIndex={0}>{p.lines.map((l, i) => <div key={i} className={`cd-line ${l.kind}`}>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}{l.text}</div>)}{p.cut && <div className="cd-line meta">… more lines not shown</div>}</pre>}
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

/** Turn mode: loaded only when opened, so Branch alone makes the same one request as before. */
function TurnPane({ id, turn, setTurn }: { id: string; turn: number | null; setTurn: (n: number | null) => void }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [undoErr, setUndoErr] = useState<string | null>(null)
  const [rev, setRev] = useState(0) // bumped after an undo so the list and the diff reload
  const cps = usePoll(() => codeApi.checkpoints(id), null, `${id}:${rev}`)
  // Turn n is the change from checkpoint n-1 to n, so checkpoint 0 is a baseline and not a turn.
  const turns = useMemo(() => (cps.data?.turns ?? []).filter((t) => t.turn >= 1).sort((a, b) => b.turn - a.turn), [cps.data])
  const sel = turn !== null && turns.some((t) => t.turn === turn) ? turn : turns[0]?.turn ?? null
  const undo = async () => {
    if (sel === null) return
    setBusy(true); setUndoErr(null)
    try { await codeApi.undoTurn(id, sel); setConfirm(false); setTurn(null); setRev((r) => r + 1) } catch (e) { setConfirm(false); setUndoErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      {turns.length > 0 && sel !== null && (
        <div className="cd-bar">
          <Select label="Turn" value={String(sel)} options={turns.map((t) => ({ value: String(t.turn), label: `Turn ${t.turn} · ${when(t.at)}` }))} onChange={(v) => setTurn(Number(v))} />
          <Button size="sm" variant="secondary" icon="reply" onClick={() => setConfirm(true)}>Undo turn {sel}</Button>
        </div>
      )}
      {undoErr && <Banner kind="error" onDismiss={() => setUndoErr(null)}>{undoErr}</Banner>}
      {cps.err ? <Banner kind="error" onRetry={() => void cps.reload()}>{cps.err}</Banner>
        : !cps.data ? <Skeleton lines={4} />
        : sel === null ? <p className="hint">No turns recorded yet. A turn is recorded each time the session finishes one.</p>
        : <View k={`t:${id}:${sel}:${rev}`} load={() => codeApi.turnDiff(id, sel)} empty={`Turn ${sel} changed no files.`} />}
      {confirm && sel !== null && (
        <Dialog title={`Undo turn ${sel}?`} size="sm" onClose={() => setConfirm(false)} footer={<><Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button><Button variant="danger" loading={busy} onClick={() => void undo()}>Undo turn {sel}</Button></>}>
          Files in the session folder go back to how they were before turn {sel}{sel === turns[0]?.turn ? '' : ', and every later turn is undone with it'}. New files it made are removed. This does not undo commits.
        </Dialog>
      )}
    </>
  )
}

function CommitsPane({ id, commit, setCommit }: { id: string; commit: string | null; setCommit: (s: string) => void }) {
  const cms = usePoll(() => codeApi.commits(id), null, id)
  const commits = cms.data?.commits ?? []
  const sel = commit && commits.some((c) => c.sha === commit) ? commit : commits[0]?.sha ?? null
  return (
    <>
      {sel !== null && <div className="cd-bar"><Select label="Commit" value={sel} options={commits.map((c) => ({ value: c.sha, label: `${c.sha.slice(0, 7)} ${c.subject}`.slice(0, 80) }))} onChange={setCommit} /></div>}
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
