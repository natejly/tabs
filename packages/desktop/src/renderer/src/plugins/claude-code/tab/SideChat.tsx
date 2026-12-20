import { SCRATCH_REPO, type CodeSession } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { reposOn, serverMachineId } from '../../../lib/codeMachines'
import { emit, on } from '../../../lib/bus'
import { Banner, Button, Dialog, Select } from '../../../ui'
import { codeApi } from '../api'
import { usePoll } from '../../coding/hooks'
import { useCodeMachines } from '../useCodeMachines'
import { tabApi } from './api'
import { openSession } from './Handoff'
import { t } from '../../../../../shared/i18n'

/** Ask in a side chat (/side, /btw, Details, ⌘K): a new session in this session's folder that starts from its record, opened beside this tab. Throws the server's refusal sentence. */
export async function askSide(s: Pick<CodeSession, 'id' | 'agentId'>, prompt: string): Promise<void> {
  const r = await tabApi.side(s.id, prompt)
  openSession(r.sessionId, s.agentId, r.session.title, true)
  emit('code:update', { sessionId: r.sessionId })
}

/** "New session on <branch>": an idle session in this session's own worktree (no new worktree is made). Throws the server's refusal sentence. */
export async function startHere(s: Pick<CodeSession, 'repoId' | 'cwd' | 'engine' | 'model' | 'machineId' | 'agentId'>): Promise<void> {
  const r = await codeApi.start({ repoId: s.repoId, worktreePath: s.cwd, engine: s.engine ?? 'claude-code', ...(s.model ? { model: s.model } : {}), ...(s.machineId ? { machineId: s.machineId } : {}) })
  openSession(r.id, s.agentId, r.title, true)
  emit('code:update', { sessionId: r.id })
}

/** The question for a side chat. Starts with `initial` (selected text, when it was asked from a selection). */
export function SideChatDialog({ s, initial = '', onClose }: { s: CodeSession; initial?: string; onClose: () => void }) {
  const [q, setQ] = useState(initial)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const go = async () => { setBusy(true); setErr(null); try { await askSide(s, q.trim()); onClose() } catch (e) { setErr(errText(e)); setBusy(false) } }
  return (
    <Dialog title={t('Ask in a side chat')} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!q.trim() || busy} loading={busy} onClick={() => void go()}>{t('Ask')}</Button></>}>
      <div className="ct-ho" data-testid="ct-side">
        <p className="hint">{t('A separate conversation in this folder that starts from this session\'s record. It stays out of this session\'s history and the sessions list; merge a reply back when you want it here.')}</p>
        <label className="ct-ho-row col"><span>{t('Question')}</span><textarea data-autofocus aria-label={t('Question')} rows={4} value={q} maxLength={8000} placeholder={t('Why does the login test fail?')} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && q.trim() && !busy) void go() }} /></label>
        {err && <Banner kind="error">{err}</Banner>}
      </div>
    </Dialog>
  )
}

/** Where a session can move: the projects on its own computer, or no project at all. `folderGone` words it as the recovery step. */
export function MoveProjectDialog({ s, folderGone = false, initial = '', onClose, onDone }: { s: CodeSession; folderGone?: boolean; /** Project to have picked already (a row dropped on its folder). */ initial?: string; onClose: () => void; onDone?: () => void }) {
  const { machines } = useCodeMachines()
  const [repos, setRepos] = useState<{ id: string; label: string; machineId?: string }[] | null>(null)
  const [to, setTo] = useState(initial)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void codeApi.config().then((c) => setRepos(c.repos)).catch((e) => { setRepos([]); setErr(errText(e)) }) }, [])
  const options = reposOn(repos ?? [], serverMachineId(machines), machines).filter((r) => r.id !== s.repoId || folderGone)
  const go = async () => {
    setBusy(true); setErr(null)
    try { await tabApi.moveProject(s.id, to === SCRATCH_REPO ? { scratch: true } : { repoId: to }); emit('code:update', { sessionId: s.id }); onDone?.(); onClose() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title={folderGone ? t('Change project folder') : t('Move to project')} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!to || busy} loading={busy} onClick={() => void go()}>{folderGone ? t('Use it') : t('Move')}</Button></>}>
      <div className="ct-ho" data-testid="ct-move-project">
        <p className="hint">{t('{v0}The conversation and its links stay. The next message runs in the folder you pick. Its earlier worktree and branch are kept on disk.', { v0: folderGone ? 'The folder this session worked in is gone. ' : '' })}</p>
        <label className="ct-ho-row"><span>{t('Project')}</span><Select label={t('Project')} value={to} options={[{ value: '', label: t('Pick a project') }, ...options.map((r) => ({ value: r.id, label: r.label })), ...(s.scratch ? [] : [{ value: SCRATCH_REPO, label: t('No project (a fresh scratch folder)') }])]} onChange={setTo} /></label>
        {err && <Banner kind="error">{err}</Banner>}
      </div>
    </Dialog>
  )
}

/** Details rows: Side chat, New session on this worktree, Move to project. */
export function SideRows({ s, idle, onNote }: { s: CodeSession; idle: boolean; onNote(text: string | null): void }) {
  const [side, setSide] = useState(false)
  const [move, setMove] = useState(false)
  const [busy, setBusy] = useState(false)
  const here = async () => { setBusy(true); onNote(null); try { await startHere(s) } catch (e) { onNote(errText(e)) } finally { setBusy(false) } }
  return (
    <>
      {!s.sideOf && <Button variant="ghost" className="dp-row" data-testid="dp-side" title={t('Ask a question in a separate conversation that starts from this session')} onClick={() => setSide(true)}><Icon name="chat" /><span className="dp-label truncate">{t('Ask in side chat')}</span></Button>}
      {!s.scratch && !s.peer && <Button variant="ghost" className="dp-row" data-testid="dp-new-here" disabled={busy} title={t('A new session in this worktree, without making another')} onClick={() => void here()}><Icon name="plus" /><span className="dp-label truncate">{t('New session on {v0}', { v0: s.branch ?? 'this worktree' })}</span></Button>}
      {!s.peer && <Button variant="ghost" className="dp-row" data-testid="dp-move" disabled={!idle} title={idle ? t('Keep the conversation, run the next message in another project') : t('Stop it or wait until it is idle')} onClick={() => setMove(true)}><Icon name="folder" /><span className="dp-label truncate">{t('Move to project…')}</span></Button>}
      {side && <SideChatDialog s={s} onClose={() => setSide(false)} />}
      {move && <MoveProjectDialog s={s} onClose={() => setMove(false)} />}
    </>
  )
}

/** Under the header when the session's folder is gone: sending pauses (the server refuses it) until the owner picks Check again, Change project folder or Continue without project. */
export function FolderGone({ s }: { s: CodeSession }) {
  const gone = usePoll(() => (s.peer ? Promise.resolve(null) : tabApi.folder(s.id).catch(() => null)), 10_000, s.id)
  const [pick, setPick] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!gone.data?.gone) return null
  const without = async () => { setBusy(true); setErr(null); try { await tabApi.moveProject(s.id, { scratch: true }); emit('code:update', { sessionId: s.id }); await gone.reload() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return (
    <Banner kind="warn">
      <span data-testid="ct-folder-gone">{t('The folder this session works in is gone ({cwd}). Sending is paused.', { cwd: gone.data.cwd })}</span>
      {err && <span className="error-text"> {err}</span>}
      {' '}<Button size="sm" variant="ghost" disabled={busy} onClick={() => void gone.reload()}>{t('Check again')}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPick(true)}>{t('Change project folder')}</Button>
      {!s.scratch && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void without()}>{t('Continue without project')}</Button>}
      {pick && <MoveProjectDialog s={s} folderGone onClose={() => setPick(false)} onDone={() => void gone.reload()} />}
    </Banner>
  )
}

/** ⌘K > "Ask in side chat…" (with text selected in the transcript, that text starts the question): opens the dialog on the front session tab. */
export function SideChatHost({ s, front }: { s: CodeSession; front: boolean }) {
  const [initial, setInitial] = useState<string | null>(null)
  useEffect(() => on('code:side', (d) => { if (front) setInitial(String((d as { text?: string } | undefined)?.text ?? '')) }), [front])
  return initial === null || s.sideOf ? null : <SideChatDialog s={s} initial={initial} onClose={() => setInitial(null)} />
}
