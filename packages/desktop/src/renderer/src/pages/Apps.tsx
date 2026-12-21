import { skillBlurb, skillTitle } from '../lib/skillText'
import { useAppsFilter } from '../lib/appsFilter'
import type { AppRow, RecommendedItem, RecommendedResponse, Skill, StageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { AddMcpDialog } from '../components/apps/AddMcpDialog'
import { AddSkillDialog } from '../components/apps/AddSkillDialog'
import { AppDetail } from '../components/apps/AppDetail'
import { AppIcon } from '../components/apps/AppIcon'
import { ReviewDialog } from '../components/plugins/ReviewDialog'
import { ConnectButton } from '../components/apps/ConnectButton'
import { SkillDetail } from '../components/apps/SkillDetail'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { defaultBadge, pillOf } from '../lib/apps'
import { groupPage, pluginCards } from '../lib/plugins'
import { takeOpenApp } from '../lib/tour'
import { Button, EmptyState, SkeletonList } from '../ui'
import { ErrorBanner } from './common'
import { PluginAdmin } from './SettingsPlugins'
import { t } from '../../../shared/i18n'

type Open = { type: 'app'; id: string; connect?: boolean; account?: string } | { type: 'skill'; name: string } | null

export function Card({ icon, title, desc, pill, tone, sub, badge, onClick, footer }: { sub?: string; badge?: string | null; icon: ReactNode; title: string; desc: string; pill: string; tone: string; onClick(): void; footer?: ReactNode }) {
  const card = (
    <button type="button" className="card interactive app-card" onClick={onClick}>
      <span className="row gap">{icon}<span className="grow stack app-card-text"><strong className="truncate">{title}</strong><span className="hint app-desc">{desc}</span></span></span>
      <span className="row gap">{pill && <span className={`badge ${tone}`}>{pill}</span>}{badge && <span className="badge">{badge}</span>}{sub && <span className="hint truncate">{sub}</span>}</span>
    </button>
  )
  return footer ? <div className="app-cell">{card}<div className="app-cell-foot">{footer}</div></div> : card // the Connect button is a sibling of the card button, never nested in it
}

function AddCard({ label, help, onClick, setting }: { label: string; help?: string; onClick(): void; setting?: string }) {
  return <button type="button" className="app-card app-add" data-setting={setting} onClick={onClick}><Icon name="plus" size={16} /> <span className="stack"><span>{label}</span>{help && <span className="hint">{help}</span>}</span></button>
}

function Group({ title, help, setting, children }: { title: string; help: string; setting: string; children: ReactNode }) {
  return <section className="sec" aria-label={title} data-setting={setting}><h2 className="sec-title">{title}</h2><p className="hint">{help}</p><div className="app-grid">{children}</div></section>
}

/** Settings > Connections > Apps: apps (accounts, Claude Code, MCP servers), plugins (built in + packages) and skills as one card grid. */
export function Apps({ onDetail, view = 'connections' }: { onDetail?(open: boolean): void; /** Dev mode, Engines & Macs shows only the built-in features. */ view?: 'connections' | 'engines' } = {}) {
  const { devMode, navigate } = useApp()
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const q = useAppsFilter() // the Settings search box above narrows this list
  const [err, setErr] = useState<unknown>(null)
  const [open, setOpen] = useState<Open>(() => { const t = takeOpenApp(); return t ? { type: 'app', ...t } : null })
  const [dialog, setDialog] = useState<'mcp' | 'skill' | null>(null)
  const [recs, setRecs] = useState<RecommendedResponse | null>(null)
  const [preset, setPreset] = useState<RecommendedItem | null>(null)
  const [review, setReview] = useState<StageResponse | null>(null)

  const load = useCallback(() => {
    setErr(null)
    api.managePlugins().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) })
    api.recommended().then(setRecs).catch(() => setRecs(null)) // a missing list only hides the section
    api.skills().then(setSkills).catch((e) => { setErr(e); setSkills((s) => s ?? []) })
  }, [])
  useEffect(load, [load])

  useEffect(() => on('apps:open', () => { const t = takeOpenApp(); if (t) { setOpen({ type: 'app', ...t }); load() } }), [load])

  useEffect(() => { onDetail?.(open !== null) }, [open, onDetail])
  useEffect(() => () => onDetail?.(false), [onDetail])
  const back = () => { setOpen(null); load() }
  const row = open?.type === 'app' ? rows?.find((r) => r.id === open.id) : undefined
  const isPlugin = !!row && (row.kind === 'builtin' && !row.app || row.id.startsWith('pkg:'))
  const reviewer = review && <ReviewDialog stage={review} onClose={() => setReview(null)} onDone={load} />
  if (open?.type === 'app' && row) return <><AppDetail row={row} onBack={back} onChanged={load} autoConnect={open.connect} reconnect={open.account} onOpen={(id) => setOpen({ type: 'app', id })} extra={<>{isPlugin ? <PluginAdmin r={row} onBack={back} reload={load} onStage={setReview} /> : undefined}</>} />{reviewer}</>
  if (open?.type === 'skill') return <SkillDetail name={open.name} onBack={back} onChanged={load} />

  const g = groupPage(rows ?? [], q, devMode)
  const plugins = pluginCards(rows ?? [], g.plugins, q)
  const appCard = (r: AppRow) => {
    // Core stands in for its folded plugins: it is not ready while any of them needs setup, so their Connect prompts stay visible.
    const p = r.includes?.some((i) => i.state !== 'ready') && r.state === 'ready' ? { label: t('Needs setup'), tone: 'warn' } : pillOf(r)
    const desc = r.includes?.length ? `Includes ${[...new Set(r.includes.map((i) => i.section))].join(', ')}` : r.description
    return <Card key={r.id} icon={<AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />} title={r.name} desc={desc} pill={p.label} tone={p.tone} badge={defaultBadge(r)} sub={r.account?.label} onClick={() => setOpen({ type: 'app', id: r.id })}
      footer={r.connect && r.state === 'needs_connection' ? <ConnectButton row={r} onChanged={load} onOpenApp={() => setOpen({ type: 'app', id: r.id })} /> : undefined} />
  }
  const start = (r: RecommendedItem) => {
    if (r.how.kind === 'app') setOpen({ type: 'app', id: r.how.pluginId, connect: true })
    else if (r.how.kind === 'navigate') navigate(r.how.target)
    else { setPreset(r); setDialog('mcp') }
  }
  const needle = q.toLowerCase().trim()
  const recItems = (recs?.items ?? []).filter((r) => !needle || `${r.name} ${r.benefit}`.toLowerCase().includes(needle))
  const recAction = (r: RecommendedItem) => r.how.kind === 'navigate' ? r.how.label : r.how.kind === 'app' ? 'Set up' : 'Add'
  const mine = skills?.filter((s) => !q || `${s.name} ${s.description}`.toLowerCase().includes(q.toLowerCase().trim())) ?? []
  return (
    <div className="page">
            <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {rows === null || skills === null ? <SkeletonList rows={4} /> : (
        <div className="stack apps-groups">
          {view === 'connections' && (recItems.length > 0 || !!recs?.hidden) && <Group title={t('Recommended')} help="Worth setting up, one click each." setting="apps.recommended">
            {recItems.map((r) => {
              const desktopOnly = r.how.kind === 'local' && !window.desktop // a local program is added from the desktop app
              return <Card key={r.id} icon={<AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />} title={r.name} desc={r.available ? r.benefit : (r.reason ?? r.benefit)} pill={r.available ? '' : 'Unavailable'} tone="warn" onClick={() => r.available && !desktopOnly && start(r)}
                footer={<span className="row gap wrap">
                  <Button type="button" variant="primary" size="sm" disabled={!r.available || desktopOnly} onClick={() => start(r)}>{recAction(r)}</Button>
                  <Button type="button" size="sm" aria-label={`Hide ${r.name}`} onClick={() => { setRecs({ ...recs!, items: recs!.items.filter((x) => x.id !== r.id), hidden: recs!.hidden + 1 }); api.dismissRecommended(r.id).then(setRecs).catch(() => load()) }}>{t('Hide')}</Button>
                  {desktopOnly && <span className="hint">{t('Open the desktop app to add this.')}</span>}
                </span>} />
            })}
            {!!recs?.hidden && <button type="button" className="app-card app-add" onClick={() => api.restoreRecommended().then(setRecs).catch(() => load())}><span className="stack"><span>{t('Show {hidden} hidden', { hidden: recs.hidden })}</span></span></button>}
          </Group>}
          {view === 'connections' && <Group title={t('Apps')} help="Accounts and services your Bots can use." setting="apps.list">{g.apps.map(appCard)}<AddCard setting="apps.add-server" label={t('Add a custom app')} help="For developers: connect an MCP server." onClick={() => setDialog('mcp')} /></Group>}
          {view === 'engines' && <Group title={t('Built-in features')} help="Built-in abilities you can turn on or off." setting="apps.plugins">{plugins.map(appCard)}</Group>}
          {view === 'connections' && <Group title={t('Skills')} help="Step-by-step know-how a Bot follows for a kind of task." setting="apps.skills">
            {mine.map((s) => (
              <Card key={s.name} icon={<AppIcon icon="sparkle" name={s.name} />} title={devMode ? s.name : skillTitle(s.name)} desc={devMode ? s.description : skillBlurb(s.description)}
                pill={s.status === 'ok' ? '' : 'Review changes'} tone="warn" onClick={() => setOpen({ type: 'skill', name: s.name })} />
            ))}
            <AddCard label={t('Add skill')} onClick={() => setDialog('skill')} />
          </Group>}
          {q && view === 'connections' && !g.apps.length && !mine.length && <EmptyState title={t('No matches')} />}
        </div>
      )}
      {dialog === 'mcp' && <AddMcpDialog preset={preset ?? undefined} onClose={() => { setDialog(null); setPreset(null) }} onAdded={(id) => { setDialog(null); setPreset(null); load(); setOpen({ type: 'app', id }) }} />}
      {dialog === 'skill' && <AddSkillDialog onClose={() => setDialog(null)} onInstalled={() => { setDialog(null); load() }} />}
      {reviewer}
    </div>
  )
}
