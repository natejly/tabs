import { useCallback, useEffect, useRef, useState } from 'react'
import type { BoxInfo, CapabilitySlot } from '@boathouse/protocol'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { BOX_BADGE, clickConfirm, fmtBytes, fmtMem, fmtPct, MEMORY_CHOICES, resetCopy, UPDATE_COPY, type Danger } from './boxes'
import { Banner, EmptyState, Switch, Button } from '../../ui'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { isMac } from '../../components/ShortcutList'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

const MISSING = "The container CLI isn't installed, so Apple containers stay off."

/** Settings › Computer. `appleAvailable` is false when the `container` CLI is not on PATH. */
export function ComputerRuntime({ value, appleAvailable, note, onChange }: {
  value: 'docker' | 'apple-container'
  appleAvailable: boolean
  note?: string
  onChange(v: 'docker' | 'apple-container'): void
}) {
  return (
    <>
      <SettingRow setting="computer.runtime" label={t('Bot computers run in')} desc={t('Where a Bot\'s screen and files live.')}>
        {(id) => (
          <select id={id} value={value} onChange={(e) => onChange(e.target.value as 'docker' | 'apple-container')}>
            <option value="docker">{t('Docker')}</option>
            <option value="apple-container" disabled={!appleAvailable}>{t('Apple containers')}</option>
          </select>
        )}
      </SettingRow>
      {!appleAvailable && note && <p className="hint" role="status">{note}</p>}
    </>
  )
}

export function ComputerSettings() {
  const { settings, patchSettings } = useApp()
  const [slot, setSlot] = useState<CapabilitySlot | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    api.capabilities().then((rows) => setSlot(rows.find((r) => r.id === 'sandbox') ?? null)).catch((e) => setErr(errText(e)))
  }, [])
  useEffect(() => { load() }, [load])
  const apple = slot?.providers.find((p) => p.id === 'apple-container')
  const appleAvailable = apple?.state === 'available' || apple?.state === 'enabled'
  const value = slot?.global === 'apple-container' ? 'apple-container' : 'docker'
  return (
    <Sec title={t('Bot computers')}>
      {err && <p className="error-text" role="alert">{err}</p>}
      {/* Off macOS Docker is the only choice (the server runs a saved Apple containers on it). */}
      {slot && isMac() && (
        <ComputerRuntime
          value={value}
          appleAvailable={appleAvailable}
          note={appleAvailable ? undefined : (apple?.hint ?? MISSING)}
          onChange={async (id) => {
            setErr(null)
            try { setSlot(await api.setCapability('sandbox', id)) } catch (e) { setErr(errText(e)) }
          }}
        />
      )}
      <UnusedStorage />
    </Sec>
  )
}

/** Live screenshot of a running box, refreshed every ~5 s while mounted (a blob URL, revoked on replace). */
function Preview({ agentId }: { agentId: string }) {
  const [src, setSrc] = useState<string>()
  const last = useRef<string>()
  const viewActive = useViewActive()
  useEffect(() => {
    let dead = false
    const tick = () => api.displayShot(agentId).then((u) => {
      if (dead) return URL.revokeObjectURL(u)
      if (last.current) URL.revokeObjectURL(last.current)
      last.current = u; setSrc(u)
    }).catch(() => {})
    void tick()
    const t = viewActive ? setInterval(tick, 5000) : undefined
    return () => { dead = true; clearInterval(t); if (last.current) URL.revokeObjectURL(last.current) }
  }, [agentId, viewActive])
  return src ? <img src={src} alt="" className="box-thumb" /> : null
}

/** Settings › Computer › Bot computers: state, usage, memory limit, dock, snapshot, cleanup, update, reset. */
export const BotComputers = ({ agentId }: { agentId: string }) => <Boxes agentId={agentId} />
export const UnusedStorage = () => <Boxes orphans />

function Boxes({ agentId, orphans: onlyOrphans }: { agentId?: string; orphans?: boolean }) {
  const [rows, setRows] = useState<BoxInfo[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [armed, setArmed] = useState<{ id: string; kind: Danger } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const load = useCallback((keepErr?: boolean) => api.computerBoxes().then((r) => { setRows(r); if (keepErr !== true) setErr(null) }).catch((e) => setErr(errText(e))), [])
  const viewActive = useViewActive()
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => void load(), 5000); return () => clearInterval(t) }, [load, viewActive])
  useEffect(() => () => clearTimeout(timer.current), [])
  const arm = (id: string, kind: Danger, go: () => Promise<void>) => {
    const r = clickConfirm(armed?.id === id ? armed.kind : null, kind)
    clearTimeout(timer.current)
    if (!r.act) { setArmed({ id, kind }); timer.current = setTimeout(() => setArmed(null), 8000); return }
    setArmed(null)
    void run(id, go)
  }
  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id); setErr(null); setNote(null)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(null); void load(true) }
  }
  const orphan = armed?.id === '' && armed.kind === 'orphans'
  return (
    <>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {note && <p className="hint" role="status">{note}</p>}
      {onlyOrphans ? null : !rows ? null : rows.filter((b) => !agentId || b.agentId === agentId).length === 0 ? <EmptyState title={t('No computer yet')} /> : (
        <ul className="plain" data-setting="computer.boxes">
          {rows.filter((b) => !agentId || b.agentId === agentId).map((b) => {
            const on = b.state === 'running', mine = armed?.id === b.agentId ? armed.kind : null, off = busy !== null || b.state === 'unavailable'
            const reset = resetCopy(b.snapshotAt)
            return (
              <li key={b.agentId} className="stack gap-4" data-testid={`box-${b.agentId}`}>
                <div className="row gap-3">
                  {on && <Preview agentId={b.agentId} />}
                  <div className="grow stack">
                    <span className="item-title">{b.name}</span>
                    <span className="hint">{t('CPU {v0} · RAM {v1} · Disk {v2}', { v0: fmtPct(b.stats?.cpuPct), v1: fmtMem(b.stats?.memBytes, b.stats?.memLimitBytes), v2: fmtBytes(b.stats?.diskBytes) })}</span>
                  </div>
                  <span className={`badge ${BOX_BADGE[b.state].badge}`}>{BOX_BADGE[b.state].text}</span>
                </div>
                <SettingRow label={t('Memory limit')} desc={t('Applies after Update.')}>
                  {(id) => (
                    <select id={id} value={b.memoryGb} disabled={busy !== null} onChange={(e) => void run(b.agentId, () => api.boxPrefs(b.agentId, { memoryGb: Number(e.target.value) as 1 | 2 | 4 | 8 }).then(() => {}))}>
                      {MEMORY_CHOICES.map((g) => <option key={g} value={g}>{t('{g} GB', { g })}</option>)}
                    </select>
                  )}
                </SettingRow>
                <SettingRow label={t('Dock')} desc={t('The taskbar on the Bot\'s screen.')}>
                  <Switch label={`Dock for ${b.name}`} checked={b.dock} disabled={busy !== null} onChange={(v) => void run(b.agentId, () => api.boxPrefs(b.agentId, { dock: v }).then(() => {}))} />
                </SettingRow>
                <div className="row gap">
                  <Button disabled={off || b.state === 'absent'} onClick={() => void run(b.agentId, async () => { await api.boxAct(b.agentId, 'snapshot'); setNote(`Snapshot saved for ${b.name} (the computer was stopped to take it).`) })} size="sm">{t('Snapshot')}</Button>
                  <Button disabled={off || !on} onClick={() => void run(b.agentId, async () => { const r = await api.boxAct(b.agentId, 'cleanup'); setNote(`Freed ${fmtBytes(r.freedBytes)}.`) })} size="sm">{t('Clean up')}</Button>
                  {mine === 'update' ? <><Button disabled={off} onClick={() => arm(b.agentId, 'update', async () => { await api.boxAct(b.agentId, 'update') })} variant="danger" size="sm">{t('Confirm update')}</Button><Button onClick={() => setArmed(null)} size="sm">{t('Cancel')}</Button></>
                    : <Button disabled={off || b.state === 'absent'} onClick={() => arm(b.agentId, 'update', async () => {})} size="sm">{t('Update')}</Button>}
                  {mine === 'reset' ? <><Button disabled={off} onClick={() => arm(b.agentId, 'reset', async () => { await api.boxAct(b.agentId, 'restore', { wipe: reset.wipe }) })} variant="danger" size="sm">{t('Confirm reset')}</Button><Button onClick={() => setArmed(null)} size="sm">{t('Keep')}</Button></>
                    : <Button disabled={off || b.state === 'absent'} onClick={() => arm(b.agentId, 'reset', async () => {})} variant="danger" size="sm">{t('Reset')}</Button>}
                </div>
                {mine === 'update' && <p className="hint" role="status">{UPDATE_COPY}</p>}
                {mine === 'reset' && <p className="error-text" role="status">{reset.text}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {!agentId && <SettingRow setting="computer.unused-storage" label={t('Unused storage')} desc={t('Removes files left behind by deleted Bots. Other Docker data is never touched.')}>
        {orphan
          ? <><Button onClick={() => arm('', 'orphans', async () => { const r = await api.cleanupOrphans(); setNote(r.removed.length ? `Removed ${r.removed.length} unused volume${r.removed.length === 1 ? '' : 's'}.` : 'Nothing to clean up.') })} variant="danger" size="sm">{t('Confirm clean up')}</Button><Button onClick={() => setArmed(null)} size="sm">{t('Cancel')}</Button></>
          : <Button disabled={busy !== null} onClick={() => arm('', 'orphans', async () => {})} size="sm">{t('Clean up unused storage')}</Button>}
      </SettingRow>}
    </>
  )
}
