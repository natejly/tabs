import { useEffect, useState } from 'react'
import { rich } from '../../../lib/i18nRich'
import { errText } from '../../../api'
import { Banner, Button, Checkbox, Dialog, Select } from '../../../ui'
import { codeApi } from '../api'
import { gitBranchName, gitCancel, gitCommit, gitDraft, gitPr, gitProgress, gitPush, type GitProgress } from './gitCommands'
import { t, tn } from '../../../../../shared/i18n'

type Draft = Awaited<ReturnType<typeof gitDraft>>
/** Before a commit exists, "nothing to push" and "push first" only mean the commit is still to come; every other reason (no remote, a scratch folder, behind origin) is final. */
export const final = (r?: string): string | undefined => (r && !/^(Nothing to push: no commits|Commit and push first|Push the branch first)/.test(r) ? r : undefined)

/** One note for the steps that ran: only the last step's "Measured:" line (the earlier ones are stale by then and said twice). */
export const joinSteps = (out: string[]): string => out.map((l, i) => (i < out.length - 1 ? l.replace(/\s*Measured:[\s\S]*$/, '') : l)).join(' ')

/** The sheet behind "Commit, push & PR": the message to edit, how many files go in, and a step each for push and pull request (off, with the plain reason, when the repo cannot do it). The press on Commit is the owner's approval; the routes and their checks are the ones the old one-click button used. */
export function CommitSheet({ id: sid, title, onClose, onDone }: { id: string; title: string; onClose: () => void; onDone: (text: string, ok: boolean, prUrl?: string) => void }) {
  const [d, setD] = useState<Draft | null>(null)
  const [gid, setGid] = useState(sid) // which repository: the session's own, or `<session>#<n>` for another repository of its task folder
  const [repos, setRepos] = useState<{ value: string; label: string }[]>([])
  useEffect(() => { let on = true; void codeApi.sessionRepos(sid).then((r) => { if (on) { const o = r.repos.map((x) => ({ value: /\/repos\/(\d+)\/git$/.exec(x.git)?.[1] ? `${sid}#${/\/repos\/(\d+)\/git$/.exec(x.git)![1]}` : sid, label: x.branch ? `${x.name} (${x.branch})` : x.name })); setRepos(o); if (o.length && !o.some((x) => x.value === sid)) setGid(o[0]!.value) } }).catch(() => {}); return () => { on = false } }, [sid])
  const id = gid
  const [msg, setMsg] = useState('')
  const [push, setPush] = useState(false)
  const [pr, setPr] = useState(false)
  const [busy, setBusy] = useState(false)
  const [off, setOff] = useState<Set<string>>(new Set()) // files the owner unticked
  const [phase, setPhase] = useState('')
  const [secs, setSecs] = useState(0)
  const [err, setErr] = useState('')
  const [onNew, setOnNew] = useState(false) // commit on a new branch
  const [branch, setBranch] = useState('')
  const [prog, setProg] = useState<GitProgress | null>(null)
  useEffect(() => {
    let on = true
    setD(null); setOff(new Set()); setErr(''); setOnNew(false); setBranch('')
    void gitDraft(id).then((x) => {
      if (!on) return
      setD(x); setMsg(x.message)
      if (x.offerBranch) { setOnNew(true); void gitBranchName(id, x.message).then((n) => on && setBranch((b) => b || n)).catch(() => {}) } // a protected branch: the changes go on a new one
      setPush(!final(x.can.push)); setPr(!final(x.can.pr) && !final(x.can.push)) // what the old button did, where the repo can
    }).catch((e) => on && setErr(errText(e)))
    return () => { on = false }
  }, [id])
  const pushWhy = d ? final(d.can.push) : undefined
  const prWhy = d ? final(d.can.pr) ?? pushWhy : undefined
  const noun = d?.noun ?? 'pull request'
  const commitNeeded = !!d && (!d.can.commit || d.offerBranch)
  const newBranch = commitNeeded && onNew ? branch.trim() : ''
  const steps = (commitNeeded ? 1 : 0) + (push || pr ? 1 : 0)
  const label = pr ? (commitNeeded ? 'Commit, push & open' : 'Push & open') : push ? (commitNeeded ? 'Commit & push' : 'Push') : 'Commit'
  useEffect(() => {
    if (!busy) return
    const t0 = Date.now(), t = setInterval(() => { setSecs(Math.floor((Date.now() - t0) / 1000)); void gitProgress(id).then(setProg).catch(() => {}) }, 1000)
    return () => { clearInterval(t); setProg(null) }
  }, [busy, id])
  const files = d?.list.filter((f) => !f.secret) ?? []
  const picked = files.filter((f) => !off.has(f.path)).map((f) => f.path)
  const run = async () => {
    setBusy(true); setErr(''); setSecs(0)
    const out: string[] = []
    try {
      if (commitNeeded) { setPhase('Committing'); out.push(await gitCommit(id, msg.trim(), picked, d!.list.map((f) => f.path), newBranch || undefined)) }
      if (pr) { setPhase(`Pushing and opening the ${noun}`); out.push(await gitPr(id, '', title)) }
      else if (push) { setPhase('Pushing'); out.push(await gitPush(id)) }
      const text = joinSteps(out)
      onDone(text, true, /https?:\/\/\S+/.exec(text)?.[0]?.replace(/[.,)]+$/, ''))
      onClose()
    } catch (e) {
      setErr(errText(e))
      if (out.length) onDone(`${joinSteps(out)} Then it stopped: ${errText(e)}`, false) // the commit stays made; say so
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('Commit')} size="md" onClose={onClose} dismissable={!busy} footer={<><Button variant="ghost" onClick={busy ? () => void gitCancel(id) : onClose} data-testid="commit-cancel">{busy ? t('Stop') : t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!d || steps === 0 || (commitNeeded && (!msg.trim() || picked.length === 0 || (onNew && !newBranch)))} onClick={() => void run()}>{label}</Button></>}>
      <div className="dp-sheet" data-testid="commit-sheet">
        {repos.length > 1 && <label className="dp-sheet-field"><span>{t('Repository')}</span><Select label={t('Repository')} value={gid} options={repos} disabled={busy} onChange={setGid} /></label>}
        {err && <Banner kind="error">{err}</Banner>}
        {busy && phase && <p className="hint" role="status" data-testid="commit-phase">{phase}… {secs}s{prog?.active && prog.hook ? <> · {rich('running <c>{hook}</c>', { c: (x) => <code>{x}</code> }, { hook: prog.hook })}</> : null}{prog?.active && prog.line ? <> · <span data-testid="commit-line">{prog.line}</span></> : null}</p>}
        {!d && !err && <p className="hint" role="status">{t('Reading the changes…')}</p>}
        {d && (commitNeeded ? (
          <>
            <p className="hint" data-testid="commit-count">{tn(d.files, '{picked} of {n} file will be committed', '{picked} of {n} files will be committed', { picked: picked.length })}{d.branch ? <> {rich('to <b>{branch}</b>', { b: (c) => <strong>{c}</strong> }, { branch: d.branch })}</> : null}{d.secrets ? `. ${tn(d.secrets, '{n} that looks like a secret is left out', '{n} that look like secrets are left out')}.` : '.'}</p>
            <div className="dp-sheet-steps" role="group" aria-label={t('Files to commit')} data-testid="commit-files">
              {files.map((f) => <Checkbox key={f.path} checked={!off.has(f.path)} disabled={busy} onChange={(v) => setOff((o) => { const n = new Set(o); if (v) n.delete(f.path); else n.add(f.path); return n })} label={`${f.status ?? ''} ${f.path}${f.add !== undefined ? `  +${f.add} -${f.del ?? 0}` : ''}`.trim()} />)}
            </div>
            <div className="dp-sheet-steps">
              <Checkbox checked={onNew} disabled={busy || d.offerBranch} onChange={(v) => { setOnNew(v); if (v && !branch) void gitBranchName(id, msg).then(setBranch).catch(() => {}) }} label={t('Commit on a new branch')} />
              {d.offerBranch && <p className="dp-note" data-testid="branch-why">{d.can.commit}</p>}
              {onNew && <label className="dp-sheet-field"><span>{t('New branch name')}</span><input className="input" maxLength={100} aria-label={t('New branch name')} value={branch} disabled={busy} onChange={(e) => setBranch(e.target.value)} /></label>}
            </div>
            <label className="dp-sheet-field"><span>{t('Commit message')}</span><textarea className="textarea" rows={4} maxLength={2000} aria-label={t('Commit message')} value={msg} onChange={(e) => setMsg(e.target.value)} /></label>
          </>
        ) : <p className="hint" data-testid="commit-count">{d.can.commit ?? t('Nothing to commit.')}</p>)}
        {d && (
          <div className="dp-sheet-steps">
            <Checkbox checked={push || pr} disabled={!!pushWhy || pr} onChange={setPush} label={t('Push the branch')} />
            {pushWhy && <p className="dp-note" data-testid="push-why">{pushWhy}</p>}
            <Checkbox checked={pr} disabled={!!prWhy} onChange={(v) => { setPr(v); if (v) setPush(true) }} label={`Open a ${noun}`} />
            {prWhy && <p className="dp-note" data-testid="pr-why">{prWhy === pushWhy ? `No ${noun} either: the branch cannot be pushed.` : prWhy}</p>}
          </div>
        )}
      </div>
    </Dialog>
  )
}
