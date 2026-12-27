import type { AppRow, CapabilitySlot, CatalogEntry, PackageInfo, PackagePreview, StageResponse } from '@boathouse/protocol'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/apps/AppIcon'
import { stagePicked } from '../components/plugins/InstallDialog'
import { Hash } from '../components/plugins/ReviewDialog'
import { formatRelative } from '../lib/format'
import { autoLabel, confirmText, optionDisabled, optionLabel, providerPill, visibleSlots } from '../lib/capabilities'
import { originLabel } from '../lib/plugins'
import { Banner, EmptyState, Field, Switch, Button } from '../ui'
import { SearchModelStatus } from '../components/LocalFallbacks'
import { ErrorBanner, Sec } from './common'
import { SettingRow } from './settingRow'
import { rich } from '../lib/i18nRich'
import { t } from '../../../shared/i18n'

function Skills({ preview }: { preview: PackagePreview }) {
  return (
    <>
      {preview.guide && <section className="stack gap" aria-label={t('Guide text')}><h3 className="sec-title">{t('Guide text')}</h3><pre className="card pre-wrap mono">{preview.guide}</pre></section>}
      {preview.skills.length > 0 && (
        <section className="stack gap" aria-label={t('Skills')}><h3 className="sec-title">{t('Skills')}</h3>
          {preview.skills.map((s) => <details key={s.name} className="card"><summary><strong>{s.name}</strong> <span className="hint">{s.description}</span></summary><pre className="pre-wrap mono">{s.body}</pre></details>)}
        </section>
      )}
      {preview.mcp.length > 0 && (
        <section className="stack gap" aria-label={t('Connects to')}><h3 className="sec-title">{t('Connects to')}</h3>
          <ul className="list">{preview.mcp.map((m) => <li key={m.id}><div className="grow stack"><strong>{m.name}</strong><span className="mono pre-wrap">{m.url}</span></div></li>)}</ul>
        </section>
      )}
      {preview.hooks && preview.hooks.length > 0 && (
        <section className="stack gap" aria-label={t('Hooks')}><h3 className="sec-title">{t('Hooks')}</h3>
          <ul className="list">{preview.hooks.map((h, i) => <li key={i}><span className="mono pre-wrap">{t('On {event}: {server}.{tool}', { event: h.event, server: h.server, tool: h.tool })}</span></li>)}</ul>
        </section>
      )}
    </>
  )
}


/** Plugin-only part of a plugin's settings (shown inside AppDetail): the whole-app switch, package source, updates, remove. */
export function PluginAdmin({ r, onBack, reload, onStage }: { r: AppRow; onBack(): void; reload(): void; onStage(s: StageResponse): void }) {
  const [pkg, setPkg] = useState<(PackageInfo & { preview: PackagePreview | null }) | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const isPkg = !!r.package
  useEffect(() => { if (isPkg) api.packageDetail(r.id.replace(/^pkg:/, '')).then(setPkg).catch(setErr) }, [r.id, isPkg, r.version])
  useEffect(() => () => clearTimeout(timer.current), [])
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); setNote(null); try { await fn() } catch (e) { setErr(e) } finally { setBusy(false) } }
  const id = r.id.replace(/^pkg:/, '')

  const check = () => act(async () => {
    const s = r.package!.origin.kind === 'local'
      ? await (async () => { const p = await window.desktop.pickPackage(); return p ? stagePicked(p) : null })()
      : await api.checkPackage(id)
    if (!s) return
    if (s.update?.upToDate) setNote(`Up to date (version ${s.update.installedVersion}).`)
    else onStage(s)
  })
  const remove = () => {
    if (!confirming) { setConfirming(true); timer.current = setTimeout(() => setConfirming(false), 6000); return }
    clearTimeout(timer.current)
    void act(async () => { await api.removePackage(id); reload(); onBack() })
  }

  return (
    <>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {note && <Banner kind="info" onDismiss={() => setNote(null)}>{note}</Banner>}
      {r.package?.needsReview && <Banner kind="warn">{t('Its files on this computer no longer match what you approved, so it is switched off for every Bot. Check for updates to compare and restore it.')}</Banner>}
      <Sec title={t('Availability')} setting="apps.plugin-admin">
        {r.alwaysOn ? <p className="hint">{t('Always on.')}</p> : (
          <div className="row gap-3"><span className="grow">{t('On for the whole app')}</span>
            <Switch label={`${r.name} on for the whole app`} checked={r.enabledGlobally} disabled={busy} onChange={(v) => act(async () => { await api.setPluginEnabled(r.id, v); reload() })} /></div>
        )}
      </Sec>
      {r.package && (
        <section className="stack gap" aria-label={t('Source')}>
          <h3 className="sec-title">{t('Source')}</h3>
          <div className="card stack gap">
            <span>{t('Installed {when} from {origin}', { when: formatRelative(r.package.installedAt, Date.now()), origin: originLabel(r.package.origin) })}{r.package.origin.kind === 'url' ? <> (<span className="mono pre-wrap">{r.package.origin.value}</span>)</> : null}.</span>
            <span className="row gap wrap"><span className={`badge ${r.package.signed ? 'ok' : 'warn'}`}>{r.package.signed ? t('Signed by Tabs') : t('Unsigned')}</span></span>
            <Hash value={r.package.sha256} />
          </div>
        </section>
      )}
      {pkg?.preview && <Skills preview={pkg.preview} />}
      {r.package && (
        <div className="row gap wrap">
          {confirming && <p className="hint" role="status">{t('Deletes the package, its skills and its MCP servers (with any saved token), and turns it off for every Bot.')}</p>}
          <Button type="button" disabled={busy} loading={busy} onClick={check}>{t('Check for updates')}</Button>
          <span className="spacer" />
          {confirming
            ? <><Button disabled={busy} onClick={remove} variant="danger">{t('Confirm remove')}</Button><Button onClick={() => setConfirming(false)}>{t('Cancel')}</Button></>
            : <Button disabled={busy} onClick={remove} variant="danger">{t('Remove')}</Button>}
        </div>
      )}
    </>
  )
}

function LlamaHint() {
  const [l, setL] = useState<{ path: string; version: string } | undefined>()
  useEffect(() => { api.retrievalStatus().then((r) => setL(r.llama)).catch(() => {}) }, [])
  return <>{l && <span className="hint">{t('llama-server {v0}{path}', { v0: l.version && `b${l.version} · `, path: l.path })}</span>}<SearchModelStatus /></>
}

/** Picked on the page about what they do (Voice > Transcribe with, Browser, Safety > Secret providers, Bot computers run in), or not a service. */
const OWN_ROW = ['local-runtime', 'transcriber', 'sandbox', 'browser', 'credential-store']
const offered = (s: CapabilitySlot) => s.providers.some((p) => p.available) // none whose every choice belongs to another platform
/** The slots Advanced > Services offers. */
export const serviceSlots = (slots: CapabilitySlot[]) => visibleSlots(slots).filter((s) => !OWN_ROW.includes(s.id) && offered(s))

/** Which implementation runs each capability. A change that moves data asks first (two clicks, like Remove). */
export function Engines({ slots, reload, onError }: { slots: CapabilitySlot[]; reload(): void; onError(e: unknown): void }) {
  return (
    <Sec title={t('Services')} setting="apps.engines">
      <p className="hint">{t('Which service does each job. A change takes effect at the next turn.')}</p>
      <SlotRows slots={serviceSlots(slots)} reload={reload} onError={onError} />
    </Sec>
  )
}

/** One service's row on the page about what it does, instead of in Advanced > Services. */
export function ServiceRow({ slot, setting, label }: { slot: string; setting: string; label: string }) {
  const [slots, setSlots] = useState<CapabilitySlot[]>([])
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { api.capabilities().then(setSlots).catch(() => setSlots([])) }, [])
  useEffect(load, [load])
  const onError = useCallback((e: unknown) => setErr(e), [])
  return (
    <>
      <SlotRows slots={visibleSlots(slots).filter((s) => s.id === slot && offered(s))} reload={load} onError={onError} setting={setting} label={label} />
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
    </>
  )
}

function SlotRows({ slots, reload, onError, setting, label: own }: { slots: CapabilitySlot[]; reload(): void; onError(e: unknown): void; setting?: string; /** Instead of the slot's own name. */ label?: string }) {
  const [ask, setAsk] = useState<{ slot: CapabilitySlot; to: string } | null>(null)
  const set = async (slot: CapabilitySlot, to: string) => {
    setAsk(null)
    try { await api.setCapability(slot.id, to); reload() } catch (e) { onError(e) }
  }
  const change = (slot: CapabilitySlot, to: string) => {
    const from = slot.providers.find((p) => p.id === slot.global)?.label ?? slot.global
    const next = slot.providers.find((p) => p.id === to)?.label ?? to
    return confirmText(slot.id, from, next) ? setAsk({ slot, to }) : set(slot, to)
  }
  return (
    <>
      {slots.map((s) => {
        const value = s.global
        const shown = s.providers.find((p) => p.id === (value === 'auto' ? s.resolved : value))
        const pending = ask?.slot.id === s.id ? ask : null
        const label = (id: string) => s.providers.find((p) => p.id === id)?.label ?? id
        const hint = shown?.state === 'needs_connection' ? shown.hint : undefined
        return (
          <Fragment key={s.id}>
            <SettingRow setting={setting} label={own ?? s.label} desc={shown?.description}>
              {shown && providerPill(shown).label !== 'Ready' && <span className={`badge ${providerPill(shown).tone}`}>{providerPill(shown).label}</span>}
              <select aria-label={own ?? `${s.label} engine`} value={value} onChange={(e) => change(s, e.target.value)}>
                {s.side !== 'server' && <option value="auto">{autoLabel(s)}</option>}
                {s.providers.filter((p) => p.available || p.id === value).map((p) => <option key={p.id} value={p.id} disabled={optionDisabled(p) && p.id !== value}>{optionLabel(p)}</option>)}
              </select>
            </SettingRow>
            {s.id === 'retrieval' && shown?.id === 'local' && <LlamaHint />}
            {hint && <span className="hint" role="status">{hint}</span>}
            {pending && (
              <span className="row gap wrap" role="status"><span className="hint">{confirmText(s.id, label(s.global), label(pending.to))}</span>
                <Button type="button" onClick={() => set(s, pending.to)} variant="primary" size="sm">{t('Switch')}</Button>
                <Button type="button" onClick={() => setAsk(null)} size="sm">{t('Cancel')}</Button></span>
            )}
          </Fragment>
        )
      })}
    </>
  )
}

export function Catalog({ installed, onStage, onError }: { installed: AppRow[]; onStage(s: StageResponse): void; onError(e: unknown): void }) {
  const [repo, setRepo] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null)
  const [at, setAt] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const load = useCallback((refresh: boolean) => {
    setBusy('load')
    api.catalogEntries(refresh).then((c) => { setEntries(c.entries); setAt(c.fetchedAt) }).catch(onError).finally(() => setBusy(null))
  }, [onError])
  useEffect(() => { api.catalogRepo().then((c) => { setRepo(c.repo); setDraft(c.repo) }).catch(onError) }, [onError])
  const save = async () => {
    setBusy('save')
    try { const c = await api.setCatalogRepo(draft); setRepo(c.repo); setEditing(false); setEntries(null); if (c.repo) load(true) } catch (e) { onError(e) } finally { setBusy(null) }
  }
  const vOf = (id: string) => installed.find((r) => r.id === `pkg:${id}`)?.version

  return (
    <>
      {(repo === '' || editing) && (
        <div className="stack gap">
          <p className="hint desc">{t('Add a catalog: a GitHub repo with a boathouse-catalog.json. Anyone with write access to that repo controls what is offered here; every install still goes through review.')}</p>
          <Field label={t('GitHub repo (owner/repo, optionally @branch and /path)')}>{(id) => <input id={id} className="input" placeholder={t('owner/repo')} value={draft} onChange={(e) => setDraft(e.target.value)} />}</Field>
          <div className="row gap"><Button disabled={busy === 'save'} loading={busy === 'save'} onClick={save} variant="primary">{t('Save catalog')}</Button>{editing && <Button onClick={() => { setEditing(false); setDraft(repo ?? '') }}>{t('Cancel')}</Button>}</div>
        </div>
      )}
      {repo && !editing && (
        <div className="stack gap">
          <div className="row gap wrap"><span className="hint grow">{rich('Catalog: <m>{repo}</m>', { m: (c) => <span className="mono">{c}</span> }, { repo })}{at ? t(' · loaded {when}', { when: formatRelative(at, Date.now()) }) : ''}</span>
            <Button disabled={busy === 'load'} onClick={() => load(true)} size="sm">{entries ? t('Refresh') : t('Load catalog')}</Button>
            <Button onClick={() => setEditing(true)} variant="ghost" size="sm">{t('Change')}</Button></div>
          {entries && (entries.length === 0 ? <EmptyState title={t('The catalog is empty')} /> : (
            <ul className="list">{entries.map((e) => (
              <li key={e.id}><AppIcon icon={e.icon ?? 'plug'} name={e.name} size={32} homepage={e.homepage} />
                <div className="grow stack"><strong>{e.name} <span className="hint">v{e.version}</span></strong><span className="hint">{e.description}</span></div>
                <Button disabled={busy === e.id} loading={busy === e.id} onClick={async () => {
                  setBusy(e.id)
                  try { onStage(await api.stagePackage({ catalogId: e.id })) } catch (er) { onError(er) } finally { setBusy(null) }
                }} size="sm">{vOf(e.id) ? (vOf(e.id) === e.version ? t('Reinstall') : t('Update')) : t('Install')}</Button></li>
            ))}</ul>
          ))}
        </div>
      )}
    </>
  )
}
