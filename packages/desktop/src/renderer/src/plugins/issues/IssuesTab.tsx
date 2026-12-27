import { useCallback, useEffect, useMemo, useState } from 'react'
import { Icon } from '../../components/icons'
import { errText } from '../../api'
import { useApp } from '../../context'
import { registerTabKind, type TabViewProps } from '../../lib/tabKinds'
import { openItem } from '../../lib/stage'
import { Banner, Button, Dialog, EmptyState, MenuTrigger, Select, Spinner, type MenuEntry } from '../../ui'
import { Combobox } from '../../ui/index'
import { issuesApi, type ListResult, type Summary } from './api'
import { IssueDetailView } from './IssueDetail'
import { ListError } from '../pulls/ListError'
import { DEFAULT_FILTERS, INVOLVEMENT, SORTS, STATES, TRACKER_NAME, distinct, loadViews, paramsOf, pastedIssue, sameFilters, type Filters, type SavedView } from './model'
import { t } from '../../../../shared/i18n'
import '../pulls/pulls.css'

const VIEWS = 'tabs.issues.views'
const opt = (label: string, rest: string[]) => [{ value: 'any', label }, ...rest.map((v) => ({ value: v, label: v }))]
const day = (iso: string): string => iso.slice(0, 10)

function NameDialog({ initial, onSave, onClose }: { initial: string; onSave(name: string): void; onClose(): void }) {
  const [name, setName] = useState(initial)
  return (
    <Dialog title={t('Save current view')} size="sm" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>{t('Save')}</Button></>}>
      <input className="input" aria-label={t('View name')} autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) onSave(name.trim()) }} />
    </Dialog>
  )
}

function Row({ r, open }: { r: Summary; open(): void }) {
  return (
    <div className="pr-row" data-testid="issue-row">
      <Button variant="ghost" className="pr-main" onClick={open}>
        <span className="pr-title">
          <span>{r.title}</span>
          <span className="pr-badge" data-tone={r.state.category === 'open' ? 'ok' : undefined}>{r.state.name}</span>
          {r.labels.slice(0, 4).map((l) => <span key={l.name} className="pr-badge">{l.name}</span>)}
        </span>
        <span className="pr-meta">{t('{v0} {v1} {displayKey}{v3}{v4} - updated {v5}{v6}', { v0: TRACKER_NAME[r.tracker], v1: r.scopeTitle ?? r.scope, displayKey: r.displayKey, v3: r.author ? ` by ${r.author.login}` : '', v4: r.assignees.length ? ` - assigned to ${r.assignees.map((a) => a.login).join(', ')}` : '', v5: day(r.updatedAt), v6: r.commentCount ? ` - ${r.commentCount} comment${r.commentCount === 1 ? '' : 's'}` : '' })}</span>
      </Button>
    </div>
  )
}

/** Issues across every connected tracker and the repositories of the coding projects: filtered, searched, sorted, with saved views and a detail page. */
function IssuesTab({ tab, setTitle }: TabViewProps) {
  const { toast } = useApp()
  const [data, setData] = useState<ListResult | null>(null)
  const [err, setErr] = useState('')
  const [f, setF] = useState<Filters>(DEFAULT_FILTERS)
  const [views, setViews] = useState(() => loadViews(localStorage.getItem(VIEWS)))
  const [activeView, setActiveView] = useState('')
  const [naming, setNaming] = useState(false)
  const [open, setOpen] = useState(tab.ref.startsWith('https://') ? tab.ref : '')
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }))
  const key = JSON.stringify(paramsOf({ ...f, q: f.q }))
  const load = useCallback(() => { setData(null); return issuesApi.list(paramsOf(f)).then((l) => { setData(l); setErr('') }).catch((e) => setErr(errText(e))) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(load, f.q ? 300 : 0); return () => clearTimeout(t) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) setTitle('Issues') }, [open, setTitle])
  const rows = data?.entries ?? []
  const saveViews = (v: SavedView[]) => { setViews(v); localStorage.setItem(VIEWS, JSON.stringify(v)) }
  const cur = views.find((v) => v.id === activeView)
  const scopes = useMemo(() => distinct(rows, (r) => [r.scope]), [rows])
  const viewItems: MenuEntry[] = [
    ...views.map((v) => ({ label: v.name, checked: v.id === activeView, onSelect: () => { setActiveView(v.id); setF(v.filters) } })),
    ...(views.length ? ['sep' as const] : []),
    { label: t('Save current view...'), onSelect: () => setNaming(true) },
    ...(cur ? [{ label: `Update "${cur.name}"`, disabled: sameFilters(cur.filters, f), onSelect: () => saveViews(views.map((v) => (v.id === cur.id ? { ...v, filters: f } : v))) }, { label: `Delete "${cur.name}"`, danger: true, onSelect: () => { saveViews(views.filter((v) => v.id !== cur.id)); setActiveView('') } }] : []),
  ]
  const clear = () => { setF(DEFAULT_FILTERS); setActiveView('') }
  const filtered = !sameFilters({ ...f, sort: DEFAULT_FILTERS.sort }, DEFAULT_FILTERS)
  const onQuery = (q: string) => { const u = pastedIssue(q); if (u) { setOpen(u); return } set({ q }) }

  if (open) return <div className="pr" data-testid="issues-page"><IssueDetailView url={open} back={() => { setOpen(''); load() }} toast={toast} /></div>
  return (
    <div className="pr" data-testid="issues-page">
      {naming && <NameDialog initial={f.q || STATES.find((s) => s.value === f.state)!.label} onClose={() => setNaming(false)} onSave={(name) => { const v = { id: `${Date.now()}`, name, filters: f }; saveViews([...views, v]); setActiveView(v.id); setNaming(false) }} />}
      {!err && <><div className="pr-bar">
        <input className="input grow" aria-label={t('Search issues')} placeholder={t('Search by title, or paste an issue address')} value={f.q} onChange={(e) => onQuery(e.target.value)} />
        <Select label={t('Sort')} value={f.sort} options={SORTS} onChange={(v) => set({ sort: v as Filters['sort'] })} />
        <MenuTrigger label={t('Saved views')} items={viewItems}>{(p) => <Button size="sm" variant="secondary" {...p}>{cur ? cur.name : t('Views')}</Button>}</MenuTrigger>
        <Button size="sm" variant="secondary" onClick={load}>{t('Refresh')}</Button>
      </div>
      <div className="pr-bar">
        <Select label={t('State')} value={f.state} options={STATES} onChange={(v) => set({ state: v as Filters['state'] })} />
        <Select label={t('Involvement')} value={f.involvement} options={INVOLVEMENT} onChange={(v) => set({ involvement: v as Filters['involvement'] })} />
        <Select label={t('Tracker')} value={f.tracker} options={[{ value: 'any', label: t('Any tracker') }, ...Object.entries(TRACKER_NAME).map(([value, label]) => ({ value, label }))]} onChange={(v) => set({ tracker: v as Filters['tracker'] })} />
        <Combobox label={t('Project')} value={f.scope} options={opt('Any project', scopes)} onChange={(v) => set({ scope: v })} />
        <Combobox label={t('Label')} value={f.label} options={opt('Any label', distinct(rows, (r) => r.labels.map((l) => l.name)))} onChange={(v) => set({ label: v })} />
        <Combobox label={t('Assignee')} value={f.assignee} options={opt('Any assignee', distinct(rows, (r) => r.assignees.map((a) => a.login)))} onChange={(v) => set({ assignee: v })} />
        {!sameFilters(f, DEFAULT_FILTERS) && <Button size="sm" variant="ghost" onClick={clear}>{t('Clear')}</Button>}
      </div></>}
      <div className="pr-body">
        {data?.errors.map((e) => <Banner key={`${e.tracker}:${e.scope}`} kind="error">{TRACKER_NAME[e.tracker]} {e.scope}: {e.error}</Banner>)}
        {err ? <ListError title={t('Could not read issues')} err={err} retry={load} />
          : !data ? <Spinner />
          : rows.length === 0 ? (data.errors.length ? <EmptyState title={t('No issues')} desc={t('Fix the sign-in above, or connect a tracker in Settings.')} />
            : filtered ? <EmptyState title={t('Nothing matches these filters')} action={<Button onClick={clear}>{t('Clear filters')}</Button>} />
            : <EmptyState title={t('No open issues')} desc={t('Issues of your coding projects appear here. Connect Linear, Jira and more repositories in Settings.')} />)
          : rows.map((r) => <Row key={`${r.tracker}:${r.scope}:${r.key}`} r={r} open={() => setOpen(r.url)} />)}
      </div>
    </div>
  )
}

export function IssuesLauncher({ agentId }: { agentId?: string }) {
  if (!agentId) return null
  return (
    <Button variant="ghost" className="pane-row" data-testid="bot-issues" aria-label={t('Open issues')} title={t('Issues from GitHub, GitLab, Forgejo, Azure DevOps, Linear and Jira, with edits and comments as your own presses.')} onClick={() => openItem({ kind: 'issues', ref: 'all', botId: agentId, title: t('Issues') }, { beside: true })}>
      <Icon name="tasks" size={16} /><span className="grow">{t('Issues')}</span><Icon name="chevron" size={14} />
    </Button>
  )
}

registerTabKind({ kind: 'issues', scope: 'coding', icon: 'branch', title: (t) => t.title || 'Issues', component: IssuesTab })

/** One issue in its own Stage tab: `ref` is the issue address. Comment and state changes ask first, like the pull request actions. */
function IssueTab({ tab, setTitle }: TabViewProps) {
  const { toast } = useApp()
  useEffect(() => setTitle('Issue'), [setTitle])
  return <div className="pr" data-testid="issue-tab"><IssueDetailView url={tab.ref} back={() => openItem({ kind: 'issues', ref: 'all', botId: tab.botId, title: t('Issues') })} toast={toast} /></div>
}

registerTabKind({ kind: 'issue', scope: 'coding', icon: 'branch', title: (t) => t.title || 'Issue', component: IssueTab })
