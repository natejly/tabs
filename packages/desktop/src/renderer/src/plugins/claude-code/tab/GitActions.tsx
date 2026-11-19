import type { CodeForge, CodeResult } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { req } from '../../../api'
import { useApp } from '../../../context'
import { emit, on } from '../../../lib/bus'
import { formatElapsed } from '../../../lib/talk/pill'
import { Button, Checkbox, Dialog, MenuTrigger, Spinner, Tip, Tooltip, useNow } from '../../../ui'
import type { MenuEntry } from '../../../ui/index'
import { registerHeaderAction, type TabCtx } from './index'
import { DeleteScratchDialog, TurnIntoProjectDialog } from './ScratchActions'
import './git.css'

/** The owner's Commit / Push / Open PR split button (GitActionsControl). The server decides what is possible and says why not; this only draws it. The press is the approval (docs/coding-orchestration.md decision 4): no card. Merge is never here. */
export interface GitView {
  branch?: string; base?: string
  forge: { kind: CodeForge; label: string; noun: string }
  dirty: boolean; changed: { path: string; status: string; from?: string; secret: boolean }[]; changedCount: number
  working: boolean; hooks: boolean
  /** A scratch session: no Push, no PR; Turn into project instead (ScratchActions.tsx). */
  scratch?: boolean
  upstream: boolean; ahead: number; behind: number; pushed: boolean
  pr?: CodeResult['pr']; prNote?: string
  can: { commit?: string; push?: string; pr?: string }
  next: 'commit' | 'push' | 'pr' | 'view' | null
}
type Key = 'commit' | 'push' | 'pr'
const B = (id: string) => `/api/claude-code/sessions/${encodeURIComponent(id)}/git`
export const gitApi = {
  view: (id: string, q = '') => req<GitView>('GET', `${B(id)}${q}`),
  message: (id: string, paths: string[]) => req<{ message: string; generated: boolean }>('POST', `${B(id)}/message`, { paths }),
  commit: (id: string, b: { message: string; paths: string[]; seen: string[]; confirmWorking?: boolean }) => req<{ line: string }>('POST', `${B(id)}/commit`, b),
  push: (id: string) => req<{ line: string }>('POST', `${B(id)}/push`, {}),
  pr: (id: string, b: { title: string; body: string; draft: boolean }) => req<{ line: string }>('POST', `${B(id)}/pr`, b),
}
const status = (e: unknown): number | undefined => (e as { status?: number } | null)?.status
const abbr = (noun: string): string => (noun === 'merge request' ? 'MR' : 'PR')
const LABEL: Record<Key, string> = { commit: 'Commit', push: 'Push', pr: 'Open PR' }
const ICON = { commit: 'check', push: 'send', pr: 'share', view: 'share' } as const

function Running({ label, since }: { label: string; since: number }) {
  const ms = Math.max(0, useNow(1000) - since)
  return <span className="gx-run" role="status"><Spinner label={label} /><span>{label}</span><span className="tnum">{formatElapsed(ms)}</span></span>
}

function CommitDialog({ id, v, onClose, onDone }: { id: string; v: GitView; onClose: () => void; onDone: (line: string) => void }) {
  const seen = useRef(v.changed.map((f) => f.path)) // the list as the owner saw it: the server refuses a commit if the folder changed since
  const files = useRef(v.changed).current
  const [picked, setPicked] = useState<Set<string>>(() => new Set(files.filter((f) => !f.secret).map((f) => f.path))) // likely secrets start unticked
  const [msg, setMsg] = useState('')
  const [gen, setGen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [okWorking, setOkWorking] = useState(false)
  const secrets = files.filter((f) => f.secret)
  const changed = v.changed.map((f) => f.path).sort().join('\n') !== [...seen.current].sort().join('\n')
  const paths = [...picked]
  const suggest = async () => { setGen(true); setErr(null); try { setMsg((await gitApi.message(id, paths)).message) } catch (e) { setErr((e as Error).message) } finally { setGen(false) } }
  const go = async () => { setBusy(true); setErr(null); try { onDone((await gitApi.commit(id, { message: msg, paths, seen: seen.current, ...(v.working ? { confirmWorking: true } : {}) })).line); onClose() } catch (e) { setErr((e as Error).message); setBusy(false) } }
  const toggle = (p: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(p); else n.delete(p); return n })
  return (
    <Dialog title="Commit changes" size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!msg.trim() || !paths.length || changed || (v.working && !okWorking)} onClick={() => void go()}>Commit {paths.length} file{paths.length === 1 ? '' : 's'}</Button></>}>
      <div className="gx-body">
        <p className="gx-lead">Commit the ticked files on <strong>{v.branch}</strong>. Nothing else is staged.</p>
        {v.hooks && <p className="gx-warn" role="alert">Repo hooks will run, including any the agent wrote (a repo setting).</p>}
        {secrets.length > 0 && <p className="gx-warn" role="alert">{secrets.length} file{secrets.length === 1 ? ' looks' : 's look'} like secrets or credentials ({secrets.slice(0, 3).map((f) => f.path.split('/').pop()).join(', ')}{secrets.length > 3 ? ', …' : ''}). {secrets.length === 1 ? 'It is' : 'They are'} unticked: tick only if you mean to commit {secrets.length === 1 ? 'it' : 'them'}.</p>}
        {v.working && <div className="gx-warn" role="alert"><p>The session is still working, so a file may be half-written.</p><Checkbox checked={okWorking} onChange={setOkWorking} label="Commit anyway" /></div>}
        {changed && <p className="gx-warn" role="alert">The files changed since this opened. Close it and open it again.</p>}
        <ul className="gx-files" aria-label="Changed files">
          {files.map((f) => <li key={f.path}><Checkbox checked={picked.has(f.path)} onChange={(on) => toggle(f.path, on)} label={<span className="gx-row"><span className={`gx-st st-${f.status}`}>{f.status}</span><span className="truncate" title={f.path}>{f.path}</span>{f.secret && <span className="gx-flag">secret?</span>}</span>} /></li>)}
        </ul>
        <div className="gx-label"><label htmlFor="gx-msg">Commit message</label><Button size="sm" variant="ghost" loading={gen} disabled={!paths.length} onClick={() => void suggest()} tip="Sends a trimmed copy of the ticked changes (secrets removed) to your background model">Suggest message</Button></div>
        <textarea id="gx-msg" className="gx-field" rows={4} value={msg} placeholder="Describe the change" onChange={(e) => setMsg(e.target.value)} maxLength={5000} />
        {err && <p className="gx-err" role="alert">{err}</p>}
      </div>
    </Dialog>
  )
}

function PrDialog({ id, v, title, onClose, onDone }: { id: string; v: GitView; title: string; onClose: () => void; onDone: (line: string) => void }) {
  const [t, setT] = useState(title)
  const [body, setBody] = useState('')
  const [draft, setDraft] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const n = abbr(v.forge.noun)
  const go = async () => { setBusy(true); setErr(null); try { onDone((await gitApi.pr(id, { title: t, body, draft })).line); onClose() } catch (e) { setErr((e as Error).message); setBusy(false) } }
  return (
    <Dialog title={`Open a ${v.forge.noun}`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!t.trim() || t.trim().startsWith('@')} onClick={() => void go()}>Open {n}</Button></>}>
      <div className="gx-body">
        <p className="gx-lead"><strong>{v.branch}</strong> into <strong>{v.base}</strong> on {v.forge.label}.</p>
        <label className="gx-label" htmlFor="gx-title">Title</label>
        <input id="gx-title" className="gx-field" value={t} onChange={(e) => setT(e.target.value)} maxLength={300} />
        <label className="gx-label" htmlFor="gx-body">Description</label>
        <textarea id="gx-body" className="gx-field" rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
        <Checkbox checked={draft} onChange={setDraft} label="Open as a draft" />
        {err && <p className="gx-err" role="alert">{err}</p>}
      </div>
    </Dialog>
  )
}

export function GitActions({ session }: TabCtx) {
  const id = session.id
  const { toast } = useApp()
  const [v, setV] = useState<GitView | null>(null)
  const [gone, setGone] = useState(false)
  const [run, setRun] = useState<{ key: Key; since: number } | null>(null)
  const [dialog, setDialog] = useState<'commit' | 'pr' | 'project' | 'delete' | null>(null)
  const seq = useRef(0)
  const load = useCallback((q = '') => {
    const n = ++seq.current
    void gitApi.view(id, q).then((x) => { if (n === seq.current) setV(x) }).catch((e) => { if (status(e) === 404 || status(e) === 403) setGone(true) }) // an older server, or not the home device: no buttons
  }, [id])
  useEffect(() => { setV(null); setGone(false); load('?pr=1&fetch=1') }, [id, load])
  useEffect(() => { const t = setTimeout(() => load(), 400); return () => clearTimeout(t) }, [load, session.state, session.live, session.result?.at])
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = on('code:update', (d) => { if ((d as { sessionId?: string } | undefined)?.sessionId !== id) return; clearTimeout(t); t = setTimeout(() => load(), 600) })
    return () => { off(); clearTimeout(t) }
  }, [id, load])
  if (gone || !v) return null
  const n = abbr(v.forge.noun)
  const done = (line: string) => { toast(line.replace(/^Owner /, ''), { ms: 8000 }); load('?pr=1'); emit('code:update', { sessionId: id }) }
  const fail = (e: unknown) => { toast((e as Error).message ?? 'It did not go through', { ms: 8000 }); load('?pr=1') }
  const press = (k: Key) => {
    if (v.can[k]) return
    if (k === 'commit') return setDialog('commit')
    if (k === 'pr') return setDialog('pr')
    setRun({ key: k, since: Date.now() })
    void gitApi.push(id).then((r) => done(r.line), fail).finally(() => setRun(null))
  }
  const view = () => { if (v.pr?.url) void window.desktop.openExternal(v.pr.url) }
  const scratch = !!v.scratch
  const primary: 'commit' | 'push' | 'pr' | 'view' = scratch ? 'commit' : v.next ?? 'commit'
  const primaryWhy = scratch ? v.can.commit : primary === 'view' ? undefined : v.next ? undefined : v.can.commit && v.can.push && v.can.pr ? (v.can.pr?.includes('already') ? undefined : v.can.commit === 'Nothing to commit.' ? 'Nothing to commit, push or open. Everything is up to date.' : v.can.commit) : v.can.commit
  const label = primary === 'view' ? `View ${n}` : primary === 'pr' ? `Open ${n}` : LABEL[primary]
  const items: MenuEntry[] = scratch ? [
    { label: 'Commit', icon: 'check', disabled: !!v.can.commit || !!run, ...(v.can.commit ? { desc: v.can.commit } : {}), onSelect: () => press('commit') },
    'sep',
    { label: 'Turn into project…', icon: 'folder', disabled: !!run, onSelect: () => setDialog('project') },
    { label: 'Delete scratch folder…', icon: 'trash', onSelect: () => setDialog('delete') },
  ] : [
    ...(['commit', 'push', 'pr'] as const).map((k): MenuEntry => ({ label: k === 'pr' ? `Open ${n}` : LABEL[k], icon: ICON[k], disabled: !!v.can[k] || !!run, ...(v.can[k] ? { desc: v.can[k] } : k === 'push' ? { desc: `${v.branch} to origin` } : {}), onSelect: () => press(k) })),
    ...(v.pr ? ['sep' as const, { label: `View ${n} #${v.pr.number}`, icon: 'share' as const, onSelect: view }] : []),
  ]
  const sync = v.upstream ? (v.ahead || v.behind ? `${v.ahead ? `↑${v.ahead}` : ''}${v.ahead && v.behind ? ' ' : ''}${v.behind ? `↓${v.behind}` : ''}` : '') : v.ahead ? 'not pushed' : ''
  const syncTip = v.upstream ? `${v.ahead} ahead, ${v.behind} behind origin/${v.branch}` : `${v.branch} is not on origin yet (${v.ahead} commit${v.ahead === 1 ? '' : 's'} ahead of ${v.base})`
  const disabled = primary !== 'view' && (!!primaryWhy || !!run)
  const tipFor = disabled && primaryWhy ? primaryWhy : primary === 'push' ? `Push ${v.branch} to origin${v.hooks ? ' (repo hooks will run, including any the agent wrote)' : ''}` : primary === 'commit' ? `Commit changes on ${v.branch}` : primary === 'pr' ? `Open a ${v.forge.noun} for ${v.branch} into ${v.base}` : v.pr ? `${v.forge.noun} #${v.pr.number} on ${v.forge.label}` : undefined
  const main = <Button size="sm" variant="secondary" icon={ICON[primary]} disabled={disabled} className="gx-main" onClick={() => (primary === 'view' ? view() : press(primary))}>{label}</Button>
  return (
    <span className={`gx${run ? ' running' : ''}`} role="group" aria-label="Git actions" data-testid="git-actions" data-next={v.next ?? 'none'}>
      {run ? <Running label={run.key === 'push' ? 'Pushing…' : 'Working…'} since={run.since} /> : (
        <>
          <span className="gx-split">
            <Tooltip label={tipFor}><span className="gx-tipwrap" tabIndex={0}>{main}</span></Tooltip>
            <MenuTrigger label="Git actions" items={items} align="end">{(p) => <Button {...p} size="sm" variant="secondary" icon="chevron" className="gx-chev" aria-label="More git actions" />}</MenuTrigger>
          </span>
          {scratch && <Button size="sm" variant="secondary" icon="folder" data-testid="turn-into-project" onClick={() => setDialog('project')}>Turn into project</Button>}
          {!scratch && sync && <Tip label={syncTip}><span className="gx-sync tnum" tabIndex={0}>{sync}</span></Tip>}
          {!scratch && v.pr && <Tip label={`${v.forge.noun} #${v.pr.number} is ${v.pr.state}${v.pr.draft ? ' (draft)' : ''}, checks ${v.pr.checks}`}><span className={`gx-pr ${v.pr.state}`} tabIndex={0}>#{v.pr.number} {v.pr.state}</span></Tip>}
        </>
      )}
      {dialog === 'commit' && <CommitDialog id={id} v={v} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'project' && <TurnIntoProjectDialog s={session} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'delete' && <DeleteScratchDialog s={session} onClose={() => setDialog(null)} onDone={() => { setDialog(null); emit('code:update', { sessionId: id }) }} />}
      {dialog === 'pr' && <PrDialog id={id} v={v} title={session.title} onClose={() => setDialog(null)} onDone={done} />}
    </span>
  )
}
registerHeaderAction({ id: 'git', label: 'Git', order: 40, Component: GitActions, run: () => {} })
