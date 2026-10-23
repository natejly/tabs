import type { AppRow, Skill } from '@grokbot/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { AddMcpDialog } from '../components/apps/AddMcpDialog'
import { AddSkillDialog } from '../components/apps/AddSkillDialog'
import { AppDetail } from '../components/apps/AppDetail'
import { AppIcon } from '../components/apps/AppIcon'
import { ConnectButton } from '../components/apps/ConnectButton'
import { SkillDetail } from '../components/apps/SkillDetail'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { groupApps, pillOf } from '../lib/apps'
import { takeOpenApp } from '../lib/tour'
import { Avatar, EmptyState, SkeletonList } from '../ui'
import { ErrorBanner } from './common'

type Open = { type: 'app'; id: string; connect?: boolean } | { type: 'skill'; name: string } | null

function Stack({ ids }: { ids: string[] }) {
  const { agents } = useApp()
  const list = ids.map((id) => agents.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a)
  if (!list.length) return null
  return (
    <span className="app-stack" aria-label={`Used by ${list.map((a) => a.name).join(', ')}`}>
      {list.slice(0, 4).map((a) => <Avatar key={a.id} agent={a} size="sm" />)}
      {list.length > 4 && <span className="hint">+{list.length - 4}</span>}
    </span>
  )
}

function Card({ icon, title, desc, pill, tone, users, sub, onClick, footer }: { sub?: string; icon: ReactNode; title: string; desc: string; pill: string; tone: string; users: string[]; onClick(): void; footer?: ReactNode }) {
  const card = (
    <button type="button" className="card interactive app-card" onClick={onClick}>
      <span className="row gap">{icon}<span className="grow stack app-card-text"><strong className="truncate">{title}</strong><span className="hint app-desc">{desc}</span></span></span>
      <span className="row gap"><span className={`badge ${tone}`}>{pill}</span>{sub && <span className="hint truncate">{sub}</span>}<span className="spacer" /><Stack ids={users} /></span>
    </button>
  )
  return footer ? <div className="app-cell">{card}<div className="app-cell-foot">{footer}</div></div> : card // the Connect button is a sibling of the card button, never nested in it
}

function AddCard({ label, onClick }: { label: string; onClick(): void }) {
  return <button type="button" className="app-card app-add" onClick={onClick}><Icon name="plus" size={16} /> {label}</button>
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="sec" aria-label={title}><h2 className="sec-title">{title}</h2><div className="app-grid">{children}</div></section>
}

export function Apps() {
  const { agents } = useApp()
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [open, setOpen] = useState<Open>(() => { const t = takeOpenApp(); return t ? { type: 'app', ...t } : null })
  const [dialog, setDialog] = useState<'mcp' | 'skill' | null>(null)

  const load = useCallback(() => {
    setErr(null)
    api.apps().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) })
    api.skills().then(setSkills).catch((e) => { setErr(e); setSkills((s) => s ?? []) })
  }, [])
  useEffect(load, [load])
  useEffect(() => on('apps:open', () => { const t = takeOpenApp(); if (t) { setOpen({ type: 'app', ...t }); load() } }), [load])

  const back = () => { setOpen(null); load() }
  const row = open?.type === 'app' ? rows?.find((r) => r.id === open.id) : undefined
  if (open?.type === 'app' && row) return <AppDetail row={row} onBack={back} onChanged={load} autoConnect={open.connect} />
  if (open?.type === 'skill') return <SkillDetail name={open.name} onBack={back} onChanged={load} />

  const g = groupApps(rows ?? [])
  const appCard = (r: AppRow) => {
    const p = pillOf(r)
    return <Card key={r.id} icon={<AppIcon icon={r.icon} name={r.name} />} title={r.name} desc={r.description} pill={p.label} tone={p.tone} users={r.usedBy} sub={r.account?.label} onClick={() => setOpen({ type: 'app', id: r.id })}
      footer={r.connect && r.state === 'needs_connection' ? <ConnectButton row={r} onChanged={load} onOpenApp={() => setOpen({ type: 'app', id: r.id })} /> : undefined} />
  }
  const bots = agents.filter((a) => a.kind === 'bot')
  return (
    <div className="page">
      <div className="page-head"><div><h1 className="page-title">Apps</h1><p className="hint">Everything your Bots can use: apps, MCP servers, skills and built-in plugins.</p></div></div>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {rows === null || skills === null ? <SkeletonList rows={4} /> : (
        <div className="stack apps-groups">
          {g.accounts.length > 0 && <Group title="Apps">{g.accounts.map(appCard)}</Group>}
          <Group title="MCP servers">{g.mcp.map(appCard)}<AddCard label="Add server" onClick={() => setDialog('mcp')} /></Group>
          <Group title="Skills">
            {skills.map((s) => (
              <Card key={s.name} icon={<AppIcon icon="sparkle" name={s.name} />} title={s.name} desc={s.description}
                pill={s.status === 'ok' ? 'Ready' : 'Review changes'} tone={s.status === 'ok' ? 'ok' : 'warn'}
                users={bots.filter((a) => a.skills?.includes(s.name)).map((a) => a.id)} onClick={() => setOpen({ type: 'skill', name: s.name })} />
            ))}
            <AddCard label="Add skill" onClick={() => setDialog('skill')} />
          </Group>
          {g.builtin.length > 0 && <Group title="Plugins">{g.builtin.map(appCard)}</Group>}
          {!rows.length && <EmptyState title="No apps" />}
        </div>
      )}
      {dialog === 'mcp' && <AddMcpDialog onClose={() => setDialog(null)} onAdded={(id) => { setDialog(null); load(); setOpen({ type: 'app', id }) }} />}
      {dialog === 'skill' && <AddSkillDialog onClose={() => setDialog(null)} onInstalled={() => { setDialog(null); load() }} />}
    </div>
  )
}
