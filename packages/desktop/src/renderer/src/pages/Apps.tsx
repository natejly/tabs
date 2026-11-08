import type { AppRow, CapabilitySlot, Skill, StageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError } from '../api'
import { CodexStatus } from '../plugins/codex/CodexStatus'
import { AddMcpDialog } from '../components/apps/AddMcpDialog'
import { AddSkillDialog } from '../components/apps/AddSkillDialog'
import { AppDetail } from '../components/apps/AppDetail'
import { AppIcon } from '../components/apps/AppIcon'
import { InstallDialog } from '../components/plugins/InstallDialog'
import { ReviewDialog } from '../components/plugins/ReviewDialog'
import { ConnectButton } from '../components/apps/ConnectButton'
import { SkillDetail } from '../components/apps/SkillDetail'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { defaultBadge, pillOf } from '../lib/apps'
import { groupPage, pluginCards } from '../lib/plugins'
import { takeOpenApp } from '../lib/tour'
import { EmptyState, SkeletonList } from '../ui'
import { visibleSlots } from '../lib/capabilities'
import { ErrorBanner } from './common'
import { Catalog, Engines, PluginAdmin } from './SettingsPlugins'
import { Tag, rowShown } from './settingRow'

type Open = { type: 'app'; id: string; connect?: boolean; account?: string } | { type: 'skill'; name: string } | null

function Card({ icon, title, desc, pill, tone, sub, badge, onClick, footer }: { sub?: string; badge?: string | null; icon: ReactNode; title: string; desc: string; pill: string; tone: string; onClick(): void; footer?: ReactNode }) {
  const card = (
    <button type="button" className="card interactive app-card" onClick={onClick}>
      <span className="row gap">{icon}<span className="grow stack app-card-text"><strong className="truncate">{title}</strong><span className="hint app-desc">{desc}</span></span></span>
      <span className="row gap">{pill && <span className={`badge ${tone}`}>{pill}</span>}{badge && <span className="badge">{badge}</span>}{sub && <span className="hint truncate">{sub}</span>}</span>
    </button>
  )
  return footer ? <div className="app-cell">{card}<div className="app-cell-foot">{footer}</div></div> : card // the Connect button is a sibling of the card button, never nested in it
}

function AddCard({ label, onClick, setting }: { label: string; onClick(): void; setting: string }) {
  return <button type="button" className="app-card app-add" data-setting={setting} onClick={onClick}><Icon name="plus" size={16} /> {label}</button>
}

function Group({ title, setting, children }: { title: string; setting: string; children: ReactNode }) {
  return <section className="sec" aria-label={title} data-setting={setting}><h2 className="sec-title">{title}</h2><div className="app-grid">{children}</div></section>
}

/** Settings > Apps: apps (accounts, Claude Code, Cursor, MCP servers), plugins (built in + packages) and skills as one card grid. */
export function Apps() {
  const { devMode } = useApp()
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [slots, setSlots] = useState<CapabilitySlot[]>([])
  const [q, setQ] = useState('')
  const [err, setErr] = useState<unknown>(null)
  const [open, setOpen] = useState<Open>(() => { const t = takeOpenApp(); return t ? { type: 'app', ...t } : null })
  const [dialog, setDialog] = useState<'mcp' | 'skill' | 'install' | null>(null)
  const [review, setReview] = useState<StageResponse | null>(null)

  const load = useCallback(() => {
    setErr(null)
    api.managePlugins().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) })
    api.skills().then(setSkills).catch((e) => { setErr(e); setSkills((s) => s ?? []) })
  }, [])
  useEffect(load, [load])
  const loadSlots = useCallback(() => { api.capabilities().then(setSlots).catch((e) => { setSlots([]); if (!(e instanceof ApiError && e.notImplemented)) setErr(e) }) }, [])
  useEffect(loadSlots, [loadSlots])
  const onError = useCallback((e: unknown) => setErr(e), [])

  useEffect(() => on('apps:open', () => { const t = takeOpenApp(); if (t) { setOpen({ type: 'app', ...t }); load() } }), [load])

  const back = () => { setOpen(null); load() }
  const row = open?.type === 'app' ? rows?.find((r) => r.id === open.id) : undefined
  // cursor and codex are app cards; it keeps the same whole-app switch as when it lived under Plugins
  const isPlugin = !!row && (row.kind === 'builtin' && !row.app || row.id.startsWith('pkg:') || row.id === 'cursor' || row.id === 'codex')
  const reviewer = review && <ReviewDialog stage={review} onClose={() => setReview(null)} onDone={load} />
  if (open?.type === 'app' && row) return <><AppDetail row={row} onBack={back} onChanged={load} autoConnect={open.connect} reconnect={open.account} onOpen={(id) => setOpen({ type: 'app', id })} extra={<>{row.id === 'codex' && <Tag setting="apps.codex-status"><CodexStatus /></Tag>}{isPlugin ? <Tag setting="apps.plugin-admin"><PluginAdmin r={row} onBack={back} reload={load} onStage={setReview} /></Tag> : undefined}</>} />{reviewer}</>
  if (open?.type === 'skill') return <SkillDetail name={open.name} onBack={back} onChanged={load} />

  const g = groupPage(rows ?? [], q, devMode)
  const plugins = pluginCards(rows ?? [], g.plugins, q)
  const appCard = (r: AppRow) => {
    // Core stands in for its folded plugins: it is not ready while any of them needs setup, so their Connect prompts stay visible.
    const p = r.includes?.some((i) => i.state !== 'ready') && r.state === 'ready' ? { label: 'Needs setup', tone: 'warn' } : pillOf(r)
    const desc = r.includes?.length ? `Includes ${r.includes.map((i) => i.name).join(', ')}` : r.description
    return <Card key={r.id} icon={<AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />} title={r.name} desc={desc} pill={p.label} tone={p.tone} badge={defaultBadge(r)} sub={r.account?.label} onClick={() => setOpen({ type: 'app', id: r.id })}
      footer={r.connect && r.state === 'needs_connection' ? <ConnectButton row={r} onChanged={load} onOpenApp={() => setOpen({ type: 'app', id: r.id })} /> : undefined} />
  }
  const mine = skills?.filter((s) => !q || `${s.name} ${s.description}`.toLowerCase().includes(q.toLowerCase().trim())) ?? []
  return (
    <div className="page">
      <div className="page-head"><div><h2 className="sec-title">Apps</h2><p className="hint">Accounts, plugins, and skills a Bot can use.</p></div></div>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <input data-setting="apps.search" className="input" type="search" aria-label="Search apps and plugins" placeholder="Search apps and plugins" value={q} onChange={(e) => setQ(e.target.value)} />
      {rows === null || skills === null ? <SkeletonList rows={4} /> : (
        <div className="stack apps-groups">
          <Group title="Apps" setting="apps.list">{g.apps.map(appCard)}<AddCard setting="apps.add-server" label="Add server" onClick={() => setDialog('mcp')} /></Group>
          {rowShown('apps.engines', devMode) && visibleSlots(slots).length > 0 && <Engines slots={slots} reload={loadSlots} onError={onError} />}
          <Group title="Plugins" setting="apps.plugins">{plugins.map(appCard)}</Group>
          <Group title="Skills" setting="apps.skills">
            {mine.map((s) => (
              <Card key={s.name} icon={<AppIcon icon="sparkle" name={s.name} />} title={s.name} desc={s.description}
                pill={s.status === 'ok' ? '' : 'Review changes'} tone="warn" onClick={() => setOpen({ type: 'skill', name: s.name })} />
            ))}
            <AddCard setting="apps.add-skill" label="Add skill" onClick={() => setDialog('skill')} />
          </Group>
          {q && !g.apps.length && !plugins.length && !mine.length && <EmptyState title="No matches" />}
          {rowShown('apps.catalog', devMode) && (
            <section className="stack gap" aria-label="Get more plugins" data-setting="apps.catalog">
              <div className="row gap"><h3 className="sec-title grow">Get more plugins</h3><button className="btn" onClick={() => setDialog('install')}>Install from URL or file…</button></div>
              <Catalog installed={rows} onStage={setReview} onError={onError} />
            </section>
          )}
        </div>
      )}
      {dialog === 'mcp' && <AddMcpDialog onClose={() => setDialog(null)} onAdded={(id) => { setDialog(null); load(); setOpen({ type: 'app', id }) }} />}
      {dialog === 'skill' && <AddSkillDialog onClose={() => setDialog(null)} onInstalled={() => { setDialog(null); load() }} />}
      {dialog === 'install' && <InstallDialog onClose={() => setDialog(null)} onStaged={(s) => { setDialog(null); setReview(s) }} />}
      {reviewer}
    </div>
  )
}
