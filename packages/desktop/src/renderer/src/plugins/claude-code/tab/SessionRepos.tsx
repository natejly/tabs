import type { CodeSession, CodeSessionRepos } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { Banner, Select } from '../../../ui'
import { codeApi } from '../api'
import { t } from '../../../../../shared/i18n'

/** A task folder's repositories (multi-repository sessions): which are in it and, from the project's own list, one more to add to this running session on its branch. */
export function SessionRepos({ s }: { s: CodeSession }) {
  const [v, setV] = useState<CodeSessionRepos | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const n = s.taskRepos?.length ?? 0
  useEffect(() => { let on = true; void codeApi.sessionRepos(s.id).then((r) => on && setV(r)).catch(() => on && setV(null)); return () => { on = false } }, [s.id, n])
  if (!s.taskFolder || !v) return null
  const add = (path: string) => { setBusy(true); setErr(''); void codeApi.addSessionRepo(s.id, path).then(() => codeApi.sessionRepos(s.id)).then(setV).catch((e) => setErr(errText(e))).finally(() => setBusy(false)) }
  return (
    <div className="dp-row static stack gap-1" data-testid="dp-repos">
      <span className="dp-label">{t('Repositories')}</span>
      {v.repos.filter((r) => !r.submodule).map((r) => <span key={r.cwd} className="hint truncate" title={r.cwd}>{r.name}{r.branch ? ` · ${r.branch}` : ''}</span>)}
      {v.available.length > 0 && <Select label={t('Add a repository to this session')} placeholder={t('Other repositories…')} value="" disabled={busy} options={v.available.map((r) => ({ value: r.path, label: r.name }))} onChange={add} />}
      {err && <Banner kind="error">{err}</Banner>}
    </div>
  )
}
