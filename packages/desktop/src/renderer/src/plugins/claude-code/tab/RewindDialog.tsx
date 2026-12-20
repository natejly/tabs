import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { Banner, Button, Checkbox, Dialog, Skeleton } from '../../../ui'
import { emit } from '../../../lib/bus'
import { codeApi, type RewindPlan } from '../api'

const List = ({ title, items }: { title: string; items: string[] }) => items.length === 0 ? null : (
  <div><p className="hint">{title}</p><ul className="cd-list">{items.slice(0, 30).map((f) => <li key={f} className="cd-path">{f}</li>)}{items.length > 30 && <li className="hint">and {items.length - 30} more</li>}</ul></div>
)

/** The confirm: a dry run lists the exact files first, and says whether the conversation is cut too. */
export function RewindDialog({ id, turn, edit, onClose, onDone }: { id: string; turn: number; /** "Edit from here": the message to put back in the composer. */ edit?: string; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<RewindPlan | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [keep, setKeep] = useState(false) // Edit from here: cut only the conversation
  useEffect(() => { codeApi.rewindPlan(id, turn).then((p) => { setPlan(p); if (p.filesOff) setKeep(true) }, (e) => setErr(errText(e))) }, [id, turn])
  const go = async () => {
    setBusy(true); setErr(null)
    try { await codeApi.rewind(id, turn, !keep && !plan?.filesOff); if (edit !== undefined) emit('code-edit-queued', { sessionId: id, text: edit }); onDone() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  const blocked = (plan?.conflicts?.length ?? 0) > 0
  return (
    <Dialog title={edit !== undefined ? 'Edit from here?' : `Rewind to the end of turn ${turn}?`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={!plan || (blocked && !keep) || (keep && !!plan.conversationNote)} onClick={() => void go()} data-testid="rewind-confirm">Rewind</Button></>}>
      {err && <Banner kind="error">{err}</Banner>}
      {!plan && !err && <Skeleton lines={3} />}
      {edit !== undefined && <Checkbox checked={keep} onChange={setKeep} disabled={plan?.filesOff} label={plan?.filesOff ? 'Keep my files as they are (nothing is recorded for this session\'s files)' : 'Keep my files as they are (only the conversation goes back)'} data-testid="edit-keep-files" />}
      {plan && (
        <div className="cd-undo" data-testid="rewind-plan">
          {keep ? <p>The conversation goes back to before that message and it returns to the composer. Your files stay as they are.</p> : <>
          {blocked ? <p>Nothing can be changed yet. These files are different from what the later turns left, so rewinding would lose your work:</p>
            : <p>Files the later turns changed go back to how turn {turn} left them. Files you edited are never touched. A copy of the files this changes is saved first. The later turns stay in the transcript, dimmed.</p>}
          {plan.conversationNote ? <Banner kind="info">The conversation is not cut: {plan.conversationNote}.</Banner> : <p className="hint">The conversation after turn {turn} is dropped too, so the worker continues from there on your next message.</p>}
          <List title="Blocked" items={(plan.conflicts ?? []).map((c) => `${c.path} (${c.reason})`)} />
          <List title="Put back as before" items={plan.restore} />
          <List title="Removed (created by the later turns)" items={plan.remove} />
          <List title="Left alone" items={plan.skipped.map((c) => `${c.path} (${c.reason})`)} />
          {plan.notes.map((n) => <p key={n} className="hint">{n}</p>)}
          </>}
        </div>
      )}
    </Dialog>
  )
}
