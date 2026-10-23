import type { AppRow, CapabilitySlot, CatalogEntry, PackageInfo, PackagePreview, StageResponse, ToolPolicy } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api'
import { AppIcon } from '../components/apps/AppIcon'
import { ConnectButton } from '../components/apps/ConnectButton'
import { InstallDialog, stagePicked } from '../components/plugins/InstallDialog'
import { Hash, ReviewDialog } from '../components/plugins/ReviewDialog'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { autoLabel, confirmText, optionDisabled, optionLabel, providerPill, visibleSlots } from '../lib/capabilities'
import { pillOf } from '../lib/apps'
import { groupPlugins, kindLabel, originLabel } from '../lib/plugins'
import { Banner, EmptyState, Field, SkeletonList, Switch } from '../ui'
import { ErrorBanner } from './common'

const TONE: Record<ToolPolicy, string> = { allow: 'ok', ask: 'warn', block: 'bad' }

function Row({ r, onOpen, onToggle, onChanged, busy }: { r: AppRow; onOpen(): void; onToggle(on: boolean): void; onChanged(): void; busy: boolean }) {
  return (
    <li className="plug-row">
      <AppIcon icon={r.icon} name={r.name} size={36} />
      <button type="button" className="plug-main" onClick={onOpen}>
        <span className="row gap wrap"><strong className="truncate">{r.name}</strong><span className="hint">v{r.version}</span>
          <span className="badge">{kindLabel(r)}</span>
          {(r.state === 'needs_review' || r.package?.needsReview) && <span className="badge warn">Review changes</span>}</span>
        <span className="hint truncate">{r.package ? `From ${originLabel(r.package.origin)}` : r.source ? `From ${r.source.replace(/^pkg:/, '')}` : r.description}</span>
      </button>
      {r.connect && r.state === 'needs_connection' && r.enabledGlobally && <><span className={`badge ${pillOf(r).tone}`}>{pillOf(r).label}</span><ConnectButton row={r} onChanged={onChanged} onOpenApp={onOpen} /></>}
      {r.alwaysOn ? <span className="hint">Always on</span>
        : <Switch label={`${r.name} on for the whole app`} checked={r.enabledGlobally} disabled={busy} onChange={onToggle} />}
    </li>
  )
}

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
    </>
  )
}

function Detail({ r, onBack, reload, onStage }: { r: AppRow; onBack(): void; reload(): void; onStage(s: StageResponse): void }) {
  const { navigate } = useApp()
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
    <section className="sec" aria-label={r.name}>
      <div><button type="button" className="btn ghost sm" onClick={onBack}>← Plugins</button></div>
      <div className="row gap">
        <AppIcon icon={r.icon} name={r.name} size={48} />
        <div className="grow stack"><h2 className="sec-title">{r.name} <span className="hint">v{r.version}</span></h2><span className="hint">{r.description}</span>
          <span className="row gap wrap"><span className="badge">{kindLabel(r)}</span>{r.package && <span className="hint">From {originLabel(r.package.origin)}</span>}</span></div>
        {!r.alwaysOn && <Switch label={`${r.name} on for the whole app`} checked={r.enabledGlobally} disabled={busy} onChange={(v) => act(async () => { await api.setPluginEnabled(r.id, v); reload() })} />}
      </div>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {note && <Banner kind="info" onDismiss={() => setNote(null)}>{note}</Banner>}
      {!r.enabledGlobally && <Banner kind="info">Off for the whole app. No Bot gets its tools or guide.</Banner>}
      {(r.package?.needsReview) && <Banner kind="warn">Its files on this computer no longer match what you approved, so it is switched off for every Bot. Check for updates to compare and restore it.</Banner>}

      {r.package && (
        <section className="stack gap" aria-label="Source">
          <h3 className="sec-title">Source</h3>
          <div className="card stack gap">
            <span>Installed {formatRelative(r.package.installedAt, Date.now())} from {originLabel(r.package.origin)}{r.package.origin.kind === 'url' ? <> (<span className="mono pre-wrap">{r.package.origin.value}</span>)</> : null}.</span>
            <Hash value={r.package.sha256} />
          </div>
        </section>
      )}
      {pkg?.preview && <Skills preview={pkg.preview} />}

      <section className="stack gap" aria-label="Tools">
        <h3 className="sec-title">Tools</h3>
        {r.tools.length === 0 ? <p className="hint">No tools of its own.</p> : (
          <ul className="list">{r.tools.map((t) => (
            <li key={t.name}><div className="grow stack"><span className="mono">{t.name}</span>{t.description && <span className="hint app-desc">{t.description}</span>}</div>
              <span className={`badge ${TONE[t.policy]}`}>{t.policy === 'allow' ? 'Allow' : t.policy === 'ask' ? 'Ask' : 'Block'}</span></li>
          ))}</ul>
        )}
        <p className="hint">Change a tool's policy on the Apps page.</p>
      </section>

      {confirming && <p className="hint" role="status">Deletes the package, its skills and its MCP servers (with any saved token), and turns it off for every Bot.</p>}
      <div className="row gap wrap">
        <button type="button" className="btn" onClick={() => navigate('apps')}>Use per Bot in Apps</button>
        {r.package && <button type="button" className="btn" disabled={busy} aria-busy={busy} onClick={check}>Check for updates</button>}
        <span className="spacer" />
        {r.package && (confirming
          ? <><button className="btn danger primary" disabled={busy} onClick={remove}>Confirm remove</button><button className="btn" onClick={() => setConfirming(false)}>Cancel</button></>
          : <button className="btn danger" disabled={busy} onClick={remove}>Remove</button>)}
      </div>
    </section>
  )
}

function LlamaHint() {
  const [l, setL] = useState<{ path: string; version: string } | undefined>()
  useEffect(() => { api.retrievalStatus().then((r) => setL(r.llama)).catch(() => {}) }, [])
  return l ? <span className="hint">llama-server {l.version && `b${l.version} · `}{l.path}</span> : null
}

/** Tweaker mode: which implementation runs each capability. A change that moves data asks first (two clicks, like Remove). */
function Engines({ slots, reload, onError }: { slots: CapabilitySlot[]; reload(): void; onError(e: unknown): void }) {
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
    <section className="stack gap" aria-label="Engines">
      <h3 className="sec-title">Engines</h3>
      <p className="hint">Which implementation runs each capability. Changing one takes effect at the next turn.</p>
      <ul className="list">{visibleSlots(slots).map((s) => {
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

function Catalog({ installed, onStage, onError }: { installed: AppRow[]; onStage(s: StageResponse): void; onError(e: unknown): void }) {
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
          <p className="hint">Add a catalog: a GitHub repo with a boathouse-catalog.json. Anyone with write access to that repo controls what is offered here; every install still goes through review.</p>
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
              <li key={e.id}><AppIcon icon={e.icon ?? 'plug'} name={e.name} size={32} />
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

/** Settings > Plugins: the supply side (what is installed, allowed at all, updated, removed). Per-Bot use lives on Apps. */
export function SettingsPluginsPage() {
  const { advancedMode } = useApp()
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [slots, setSlots] = useState<CapabilitySlot[]>([])
  const [q, setQ] = useState('')
  const [err, setErr] = useState<unknown>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)
  const [review, setReview] = useState<StageResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { api.managePlugins().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) }) }, [])
  useEffect(load, [load])
  const loadSlots = useCallback(() => { api.capabilities().then(setSlots).catch((e) => { setSlots([]); if (!(e instanceof ApiError && e.notImplemented)) setErr(e) }) }, [])
  useEffect(loadSlots, [loadSlots])
  const onError = useCallback((e: unknown) => setErr(e), [])

  const toggle = async (r: AppRow, on: boolean) => {
    setBusy(true); setErr(null)
    try { await api.setPluginEnabled(r.id, on); load() } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const staged = (s: StageResponse) => { setDialog(false); setReview(s) }
  const cur = open ? rows?.find((r) => r.id === open) : undefined
  const g = groupPlugins(rows ?? [], q)
  const group = (title: string, list: AppRow[], empty?: string) => (list.length || empty) ? (
    <section className="stack gap" aria-label={title}>
      <h3 className="sec-title">{title}</h3>
      {list.length ? <ul className="list">{list.map((r) => <Row key={r.id} r={r} busy={busy} onOpen={() => setOpen(r.id)} onToggle={(on) => toggle(r, on)} onChanged={load} />)}</ul> : <p className="hint">{empty}</p>}
    </section>
  ) : null

  return (
    <>
      {cur ? <Detail r={cur} onBack={() => setOpen(null)} reload={load} onStage={setReview} /> : (
        <section className="sec" aria-label="Plugins">
          <h2 className="sec-title">Plugins</h2>
          <p className="hint">Boathouse features and extensions: meetings, voice, desktops, Claude Code, memory and installed packages. Turn one off and no Bot gets its tools or guide; per-Bot use and tool permissions are on the Apps page.{advancedMode ? ' Packages are pinned by SHA-256; an update shows a diff first.' : ''}</p>
          <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
          <input className="input" type="search" aria-label="Search plugins" placeholder="Search plugins" value={q} onChange={(e) => setQ(e.target.value)} />
          {rows === null ? <SkeletonList rows={4} /> : (
            <>
              {advancedMode && visibleSlots(slots).length > 0 && <Engines slots={slots} reload={loadSlots} onError={onError} />}
              {group('Built in', g.builtin)}
              {group('Packages', g.packages, q ? undefined : 'No packages installed yet.')}
              {q && !g.builtin.length && !g.packages.length && <EmptyState title="No plugin matches" />}
            </>
          )}
          <section className="stack gap" aria-label="Get more plugins">
            <div className="row gap"><h3 className="sec-title grow">Get more plugins</h3><button className="btn" onClick={() => setDialog(true)}>Install from URL or file…</button></div>
            <Catalog installed={rows ?? []} onStage={setReview} onError={onError} />
          </section>
        </section>
      )}
      {dialog && <InstallDialog onClose={() => setDialog(false)} onStaged={staged} />}
      {review && <ReviewDialog stage={review} onClose={() => setReview(null)} onDone={load} />}
    </>
  )
}
