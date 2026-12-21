import { useSyncExternalStore, type CSSProperties } from 'react'
import { useApp } from '../../context'
import { fmtSize, displayName } from '../../lib/uploads'
import { clearDone, dismissJob, retryJob, subscribeUploads, uploadJobs } from '../../lib/libraryUpload'
import { Icon } from '../../components/icons'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Per-file progress for Library uploads, on a solid surface (never glass). Mounted once in the shell so progress outlives the page that started it. */
export function UploadTray() {
  const jobs = useSyncExternalStore(subscribeUploads, uploadJobs)
  const { agents } = useApp()
  if (!jobs.length) return null
  const busy = jobs.filter((j) => j.status === 'up').length
  const done = jobs.filter((j) => j.status === 'done').length
  return (
    <div className="upload-tray" role="region" aria-label={t('Uploads')}>
      <div className="row gap upload-tray-head">
        <strong className="grow">{busy ? `Uploading ${busy} file${busy === 1 ? '' : 's'}` : t('Uploads')}</strong>
        {done > 0 && <Button type="button" onClick={clearDone} variant="ghost" size="sm">{t('Clear done')}</Button>}
      </div>
      <ul className="upload-list">
        {jobs.map((j) => {
          const bot = agents.find((a) => a.id === j.botId)?.name
          return (
            <li key={j.id} className={`upload-row ${j.status}`}>
              <div className="row gap">
                <span className="truncate grow" title={j.name}>{displayName(j.name)}</span>
                <span className="hint tnum">{j.status === 'done' ? t('Added') : fmtSize(j.size)}</span>
                {j.status === 'err' && j.file && <Button type="button" onClick={() => retryJob(j.id)} size="sm">{t('Retry')}</Button>}
                {j.status !== 'up' && <Button type="button" aria-label={`Dismiss ${displayName(j.name)}`} onClick={() => dismissJob(j.id)} variant="ghost" size="sm" className="icon"><Icon name="x" size={12} /></Button>}
              </div>
              {j.status === 'up' && <div className="progress" role="progressbar" aria-label={`Uploading ${displayName(j.name)}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(j.progress * 100)}><div className="progress-bar" style={{ '--p': j.progress } as CSSProperties} /></div>}
              {j.status === 'err' && <span className="upload-err" role="alert">{j.error}</span>}
              {bot && j.status !== 'err' && <span className="hint">{t('to {bot}\'s library', { bot })}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
