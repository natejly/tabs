import type { CodeSession } from '@boathouse/protocol'
import { rich } from '../../../lib/i18nRich'
import { useState } from 'react'
import { useApp } from '../../../context'
import { Button, Dialog } from '../../../ui'
import { scratchApi } from '../scratch'
import { useFolderPicker } from '../FolderBrowser'
import { useCodeMachines } from '../useCodeMachines'
import { t } from '../../../../../shared/i18n'

const slug = (t: string): string => t.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project'
const join = (a: string, b: string): string => `${a.replace(/[\\/]+$/, '')}/${b}`

/** Turn into project: the owner picks a folder to put the project in (a folder picker) and names it. The server refuses secret folders, the data root and a folder that already has files. */
export function TurnIntoProjectDialog({ s, name: given, onClose, onDone }: { s: Pick<CodeSession, 'id' | 'title' | 'live' | 'machineId'>; /** `/project my-app`: the folder name to start from. */ name?: string; onClose: () => void; onDone: (line: string) => void }) {
  const { toast } = useApp()
  const [parent, setParent] = useState<string | null>(null)
  const [name, setName] = useState(() => slug(given || s.title))
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { machines } = useCodeMachines()
  const folder = useFolderPicker(machines.find((m) => m.id === s.machineId) ?? machines.find((m) => m.server)) // the scratch folder is on the server's computer
  const pick = async () => { const p = await folder.pick(); if (p) { setParent(p); setErr(null) } }
  const clean = name.trim()
  const bad = !clean || /[\\/\0]/.test(clean) || clean.startsWith('.') || clean.length > 80
  const go = async () => {
    if (!parent || bad) return
    setBusy(true); setErr(null)
    try { const r = await scratchApi.toProject(s.id, join(parent, clean), clean); onDone(`Moved to ${r.path} and added as the project ${r.label}`); if (r.warning) toast(r.warning, { ms: 12000 }); onClose() } catch (e) { setErr((e as Error).message); setBusy(false) }
  }
  return (
    <Dialog title={t('Turn into project')} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!parent || bad || s.live} onClick={() => void go()}>{t('Move to project')}</Button></>}>
      <div className="gx-body">
        {folder.dialog}
        <p className="gx-lead">{rich('Moves this scratch folder, with its git history, into a folder you choose and adds it to your approved repos. The session carries on there, as a task branch off <b>main</b>.', { b: (c) => <strong>{c}</strong> })}</p>
        {s.live && <p className="gx-warn" role="alert">{t('The session is still running. Stop it first: its folder moves.')}</p>}
        <span className="gx-label">{t('Put it in')}</span>
        <div className="gx-pick"><span className="gx-path truncate" title={parent ?? undefined}>{parent ?? t('No folder chosen')}</span><Button size="sm" onClick={() => void pick()}>{t('Choose folder…')}</Button></div>
        <label className="gx-label" htmlFor="gx-pname">{t('Project folder name')}</label>
        <input id="gx-pname" className="gx-field" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        {parent && !bad && <p className="gx-hint">{rich("It will be created at <p>{path}</p>. Tabs's buttons never push; an agent's own push asks you.", { p: (c) => <span className="gx-path">{c}</span> }, { path: join(parent, clean) })}</p>}
        {err && <p className="gx-err" role="alert">{err}</p>}
      </div>
    </Dialog>
  )
}

/** Delete the scratch folder and its session, after a confirm. The server asks again (409 needsConfirm) if this were ever called without one. */
export function DeleteScratchDialog({ s, onClose, onDone }: { s: Pick<CodeSession, 'id' | 'title' | 'live'>; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const go = async () => { setBusy(true); setErr(null); try { await scratchApi.remove(s.id, true); toast(t('Scratch folder deleted')); onDone(); onClose() } catch (e) { setErr((e as Error).message); setBusy(false) } }
  return (
    <Dialog title={t('Delete scratch folder')} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="danger" loading={busy} disabled={s.live} onClick={() => void go()}>{t('Delete folder')}</Button></>}>
      <div className="gx-body">
        <p className="gx-lead">{rich('This deletes the scratch folder of <b>{title}</b> and everything in it, and removes the session. It cannot be undone. Turn it into a project first to keep the work.', { b: (c) => <strong>{c}</strong> }, { title: s.title })}</p>
        {s.live && <p className="gx-warn" role="alert">{t('The session is still running. Stop it first.')}</p>}
        {err && <p className="gx-err" role="alert">{err}</p>}
      </div>
    </Dialog>
  )
}
