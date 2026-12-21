import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import type { SettingsBlock } from '../../pages/common'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { insightApi, type InsightJob } from './api'
import { Button } from '../../ui'
import { t, localeTag } from '../../../../shared/i18n'

const when = (t?: number) => (t ? new Date(t).toLocaleString(localeTag(), { dateStyle: 'medium', timeStyle: 'short' }) : 'never run')

function JobRow({ job, reload, fail }: { job: InsightJob; reload(): void; fail(e: unknown): void }) {
  const { navigate, select } = useApp()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const act = (p: Promise<unknown>) => { setBusy(true); p.then(reload).catch(fail).finally(() => setBusy(false)) }
  if (renaming !== null) {
    const done = () => { const n = renaming.trim(); setRenaming(null); if (n && n !== job.name) act(insightApi.renameJob(job.id, n)) }
    return (
      <SettingRow label={t('Rename job')}>
        <input className="input" autoFocus aria-label={t('Job name')} maxLength={60} value={renaming} onChange={(e) => setRenaming(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) done(); else if (e.key === 'Escape') setRenaming(null) }} />
      </SettingRow>
    )
  }
  const recent = job.recent.total ? `${job.recent.finished} of last ${job.recent.total} finished` : 'no runs yet'
  return (
    <SettingRow label={job.name} desc={`${job.botName} · ${when(job.lastRunAt)} · ${recent}${job.note ? ` · ${job.note}` : ''}`}>
      <div className="row gap-1">
        <Button disabled={busy} onClick={() => act(insightApi.runJob(job.id).then(() => { select(job.botId); navigate('chat') }))} size="sm">{t('Run')}</Button>
        <Button disabled={busy} onClick={() => setRenaming(job.name)} variant="ghost" size="sm">{t('Rename')}</Button>
        <Button disabled={busy} onClick={() => (armed ? act(insightApi.deleteJob(job.id)) : (setArmed(true), setTimeout(() => setArmed(false), 4000)))} variant="danger" size="sm">{armed ? t('Confirm delete') : t('Delete')}</Button>
      </div>
    </SettingRow>
  )
}

/** Saved jobs: prompts the owner kept from finished replies, with how many of the last ten runs finished. */
export function Jobs({ botId }: { botId?: string } = {}) {
  const [jobs, setJobs] = useState<InsightJob[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const reload = useCallback(() => { insightApi.jobs().then((j) => { setJobs(j); setErr(null) }).catch((e) => setErr(errText(e))) }, [])
  useEffect(reload, [reload])
  return (
    <Sec title={t('Saved jobs')} setting="insight.jobs">
      <p className="hint">{t('A saved job is a message you can run again. In a chat, type /job save and a name.')}</p>
      {jobs?.filter((j) => !botId || j.botId === botId).map((j) => <JobRow key={j.id} job={j} reload={reload} fail={(e) => setErr(errText(e))} />)}
      {err && <p className="error-text" role="alert">{err}</p>}
    </Sec>
  )
}

export const settingsPages: Record<string, SettingsBlock> = {}
