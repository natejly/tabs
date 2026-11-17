import type { AppRow, CapabilitySlot, StageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { InstallDialog } from '../components/plugins/InstallDialog'
import { ReviewDialog } from '../components/plugins/ReviewDialog'
import { visibleSlots } from '../lib/capabilities'
import { SkeletonList, Switch } from '../ui'
import { useApp } from '../context'
import { ErrorBanner } from './common'
import { SettingRow } from './settingRow'
import { Catalog, Engines } from './SettingsPlugins'

/** Advanced › Engines & plugins (Dev mode): which implementation runs each capability, the plugin catalog, install from a URL or file. */
export function EnginesPage() {
  const { settings, patchSettings } = useApp()
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [slots, setSlots] = useState<CapabilitySlot[]>([])
  const [err, setErr] = useState<unknown>(null)
  const [dialog, setDialog] = useState(false)
  const [review, setReview] = useState<StageResponse | null>(null)
  const load = useCallback(() => { api.managePlugins().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) }) }, [])
  useEffect(load, [load])
  const loadSlots = useCallback(() => { api.capabilities().then(setSlots).catch((e) => { setSlots([]); if (!(e instanceof ApiError && e.notImplemented)) setErr(e) }) }, [])
  useEffect(loadSlots, [loadSlots])
  const onError = useCallback((e: unknown) => setErr(e), [])
  return (
    <div className="page">
      <div className="page-head"><div><h2 className="sec-title">Engines and plugins</h2><p className="hint">Which implementation runs each capability, and where plugins come from.</p></div></div>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {rows === null ? <SkeletonList rows={3} /> : (
        <div className="stack apps-groups">
          {visibleSlots(slots).length > 0 && <Engines slots={slots} reload={loadSlots} onError={onError} />}
          <section className="stack gap" aria-label="Get more plugins" data-setting="apps.catalog">
            <div className="row gap"><h3 className="sec-title grow">Get more plugins</h3><button className="btn" onClick={() => setDialog(true)}>Install from URL or file…</button></div>
            <SettingRow setting="apps.unsigned" label="Allow unsigned plugins" desc="Plugins not signed by Boathouse can add skills and MCP servers. Only turn this on for plugins you trust.">
              <Switch checked={settings.allowUnsignedPlugins === true} label="Allow unsigned plugins" onChange={(v) => void patchSettings({ allowUnsignedPlugins: v }).catch(onError)} />
            </SettingRow>
            <Catalog installed={rows} onStage={setReview} onError={onError} />
          </section>
        </div>
      )}
      {dialog && <InstallDialog onClose={() => setDialog(false)} onStaged={(s) => { setDialog(false); setReview(s) }} />}
      {review && <ReviewDialog stage={review} onClose={() => setReview(null)} onDone={load} />}
    </div>
  )
}
