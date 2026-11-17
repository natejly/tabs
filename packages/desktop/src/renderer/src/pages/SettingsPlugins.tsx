import type { AppRow, CapabilitySlot, CatalogEntry, PackageInfo, PackagePreview, StageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/apps/AppIcon'
import { stagePicked } from '../components/plugins/InstallDialog'
import { Hash } from '../components/plugins/ReviewDialog'
import { formatRelative } from '../lib/format'
import { autoLabel, confirmText, optionDisabled, optionLabel, providerPill, visibleSlots } from '../lib/capabilities'
import { originLabel } from '../lib/plugins'
import { Banner, EmptyState, Field, Switch } from '../ui'
import { SearchModelStatus } from '../components/LocalFallbacks'
import { ErrorBanner, Sec } from './common'

function Skills({ preview }: { preview: PackagePreview }) {
  return (
    <>
      {preview.guide && <section className="stack gap" aria-label="Guide text"><h3 className="sec-title">Guide text</h3><pre className="card pre-wrap mono">{preview.guide}</pre></section>}
      {preview.skills.length > 0 && (
        <section className="stack gap" aria-label="Skills"><h3 className="sec-title">Skills</h3>
          {preview.skills.map((s) => <details key={s.name} className="card"><summary><strong>{s.name}</strong> <span className="hint">{s.description}</span></summary><pre className="pre-wrap mono">{s.body}</pre></details>)}
        </section>
      )}
      {preview.mcp.length > 0 && (
        <section className="stack gap" aria-label="Connects to"><h3 className="sec-title">Connects to</h3>
          <ul className="list">{preview.mcp.map((m) => <li key={m.id}><div className="grow stack"><strong>{m.name}</strong><span className="mono pre-wrap">{m.url}</span></div></li>)}</ul>
        </section>
      )}
      {preview.hooks && preview.hooks.length > 0 && (
        <section className="stack gap" aria-label="Hooks"><h3 className="sec-title">Hooks</h3>
          <ul className="list">{preview.hooks.map((h, i) => <li key={i}><span className="mono pre-wrap">On {h.event}: {h.server}.{h.tool}</span></li>)}</ul>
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
      {r.package?.needsReview && <Banner kind="warn">Its files on this computer no longer match what you approved, so it is switched off for every Bot. Check for updates to compare and restore it.</Banner>}
      <Sec title="Availability" setting="apps.plugin-admin">
        {r.alwaysOn ? <p className="hint">Always on.</p> : (
          <div className="row gap-3"><span className="grow">On for the whole app</span>
            <Switch label={`${r.name} on for the whole app`} checked={r.enabledGlobally} disabled={busy} onChange={(v) => act(async () => { await api.setPluginEnabled(r.id, v); reload() })} /></div>
        )}
      </Sec>
      {r.package && (
        <section className="stack gap" aria-label="Source">
          <h3 className="sec-title">Source</h3>
          <div className="card stack gap">
            <span>Installed {formatRelative(r.package.installedAt, Date.now())} from {originLabel(r.package.origin)}{r.package.origin.kind === 'url' ? <> (<span className="mono pre-wrap">{r.package.origin.value}</span>)</> : null}.</span>
            <span className="row gap wrap"><span className={`badge ${r.package.signed ? 'ok' : 'warn'}`}>{r.package.signed ? 'Signed by Boathouse' : 'Unsigned'}</span></span>
            <Hash value={r.package.sha256} />
          </div>
        </section>
      )}
      {pkg?.preview && <Skills preview={pkg.preview} />}
      {r.package && (
        <div className="row gap wrap">
          {confirming && <p className="hint" role="status">Deletes the package, its skills and its MCP servers (with any saved token), and turns it off for every Bot.</p>}
          <button type="button" className="btn" disabled={busy} aria-busy={busy} onClick={check}>Check for updates</button>
          <span className="spacer" />
          {confirming
            ? <><button className="btn danger primary" disabled={busy} onClick={remove}>Confirm remove</button><button className="btn" onClick={() => setConfirming(false)}>Cancel</button></>
            : <button className="btn danger" disabled={busy} onClick={remove}>Remove</button>}
        </div>
      )}
    </>
  )
}

function LlamaHint() {
  const [l, setL] = useState<{ path: string; version: string } | undefined>()
  useEffect(() => { api.retrievalStatus().then((r) => setL(r.llama)).catch(() => {}) }, [])
  return <>{l && <span className="hint">llama-server {l.version && `b${l.version} · `}{l.path}</span>}<SearchModelStatus /></>
}

/** Dev mode: which implementation runs each capability. A change that moves data asks first (two clicks, like Remove). */
export function Engines({ slots, reload, onError }: { slots: CapabilitySlot[]; reload(): void; onError(e: unknown): void }) {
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
    <section className="stack gap" aria-label="Engines" data-setting="apps.engines">
      <h3 className="sec-title">Engines</h3>
      <p className="hint desc">Which implementation runs each capability. Changing one takes effect at the next turn.</p>
      <ul className="list">{visibleSlots(slots).filter((s) => s.id !== 'local-runtime').map((s) => {
        const value = s.global
        const shown = s.providers.find((p) => p.id === (value === 'auto' ? s.resolved : value))
        const pending = ask?.slot.id === s.id ? ask : null
        return (
          <li key={s.id}>
            <div className="grow stack">
              <span className="row gap wrap"><strong>{s.label}</strong>
                <select aria-label={`${s.label} engine`} value={value} onChange={(e) => change(s, e.target.value)}>
                  {s.side !== 'server' && <option value="auto">{autoLabel(s)}</option>}
                  {s.providers.map((p) => <option key={p.id} value={p.id} disabled={optionDisabled(p) && p.id !== value}>{optionLabel(p)}</option>)}
                </select>
                {shown && <span className={`badge ${providerPill(shown).tone}`}>{providerPill(shown).label}</span>}</span>
              {shown?.description && <span className="hint">{shown.description}</span>}
              {s.id === 'retrieval' && shown?.id === 'local' && <LlamaHint />}
              {shown?.state === 'needs_connection' && shown.hint && <span className="hint" role="status">{shown.hint}</span>}
              {pending && (
                <span className="row gap wrap" role="status"><span className="hint">{confirmText(s.id, s.providers.find((p) => p.id === s.global)?.label ?? s.global, s.providers.find((p) => p.id === pending.to)?.label ?? pending.to)}</span>
                  <button type="button" className="btn primary sm" onClick={() => set(s, pending.to)}>Switch</button>
                  <button type="button" className="btn sm" onClick={() => setAsk(null)}>Cancel</button></span>
              )}
            </div>
          </li>
        )
      })}</ul>
    </section>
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
          <p className="hint desc">Add a catalog: a GitHub repo with a boathouse-catalog.json. Anyone with write access to that repo controls what is offered here; every install still goes through review.</p>
          <Field label="GitHub repo (owner/repo, optionally @branch and /path)">{(id) => <input id={id} className="input" placeholder="owner/repo" value={draft} onChange={(e) => setDraft(e.target.value)} />}</Field>
          <div className="row gap"><button className="btn primary" disabled={busy === 'save'} aria-busy={busy === 'save'} onClick={save}>Save catalog</button>{editing && <button className="btn" onClick={() => { setEditing(false); setDraft(repo ?? '') }}>Cancel</button>}</div>
        </div>
      )}
      {repo && !editing && (
        <div className="stack gap">
          <div className="row gap wrap"><span className="hint grow">Catalog: <span className="mono">{repo}</span>{at ? ` · loaded ${formatRelative(at, Date.now())}` : ''}</span>
            <button className="btn sm" disabled={busy === 'load'} onClick={() => load(true)}>{entries ? 'Refresh' : 'Load catalog'}</button>
            <button className="btn sm ghost" onClick={() => setEditing(true)}>Change</button></div>
          {entries && (entries.length === 0 ? <EmptyState title="The catalog is empty" /> : (
            <ul className="list">{entries.map((e) => (
              <li key={e.id}><AppIcon icon={e.icon ?? 'plug'} name={e.name} size={32} homepage={e.homepage} />
                <div className="grow stack"><strong>{e.name} <span className="hint">v{e.version}</span></strong><span className="hint">{e.description}</span></div>
                <button className="btn sm" disabled={busy === e.id} aria-busy={busy === e.id} onClick={async () => {
                  setBusy(e.id)
                  try { onStage(await api.stagePackage({ catalogId: e.id })) } catch (er) { onError(er) } finally { setBusy(null) }
                }}>{vOf(e.id) ? (vOf(e.id) === e.version ? 'Reinstall' : 'Update') : 'Install'}</button></li>
            ))}</ul>
          ))}
        </div>
      )}
    </>
  )
}
