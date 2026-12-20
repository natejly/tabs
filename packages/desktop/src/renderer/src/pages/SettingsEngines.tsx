import type { AppRow, CapabilitySlot, StageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { InstallDialog } from '../components/plugins/InstallDialog'
import { ReviewDialog } from '../components/plugins/ReviewDialog'
import { visibleSlots } from '../lib/capabilities'
import { SkeletonList, Button } from '../ui'
import { ErrorBanner } from './common'
import { Catalog, Engines } from './SettingsPlugins'
import { t } from '../../../shared/i18n'

/** Advanced: which implementation runs each capability (anyone: it decides which service does the work). */
export function CapabilityEngines() {
  const [slots, setSlots] = useState<CapabilitySlot[]>([])
  const [err, setErr] = useState<unknown>(null)
  const loadSlots = useCallback(() => { api.capabilities().then(setSlots).catch((e) => { setSlots([]); if (!(e instanceof ApiError && e.notImplemented)) setErr(e) }) }, [])
  useEffect(loadSlots, [loadSlots])
  const onError = useCallback((e: unknown) => setErr(e), [])
  if (!visibleSlots(slots).length && !err) return null
  return (
    <>
      <ErrorBanner error={err} onRetry={loadSlots} onDismiss={() => setErr(null)} />
      {visibleSlots(slots).length > 0 && <Engines slots={slots} reload={loadSlots} onError={onError} />}
    </>
  )
}

/** Advanced › Plugins (Dev mode): the plugin catalog, install from a URL or file. */
export function EnginesPage() {
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [dialog, setDialog] = useState(false)
  const [review, setReview] = useState<StageResponse | null>(null)
  const load = useCallback(() => { api.managePlugins().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) }) }, [])
  useEffect(load, [load])
  const onError = useCallback((e: unknown) => setErr(e), [])
  return (
    <div className="page">
      <div className="page-head"><div><h2 className="sec-title">{t('Plugins')}</h2><p className="hint">{t('Where plugins come from, and how to install more.')}</p></div></div>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {rows === null ? <SkeletonList rows={3} /> : (
        <div className="stack apps-groups">
          <section className="stack gap" aria-label={t('Get more plugins')} data-setting="apps.catalog">
            <div className="row gap"><h3 className="sec-title grow">{t('Get more plugins')}</h3><Button onClick={() => setDialog(true)}>{t('Install from URL or file…')}</Button></div>
            <Catalog installed={rows} onStage={setReview} onError={onError} />
          </section>
        </div>
      )}
      {dialog && <InstallDialog onClose={() => setDialog(false)} onStaged={(s) => { setDialog(false); setReview(s) }} />}
      {review && <ReviewDialog stage={review} onClose={() => setReview(null)} onDone={load} />}
    </div>
  )
}
