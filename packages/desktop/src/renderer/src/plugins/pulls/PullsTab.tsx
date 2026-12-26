import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../components/icons'
import { errText } from '../../api'
import { useApp } from '../../context'
import { registerTabKind, type TabViewProps } from '../../lib/tabKinds'
import { openItem } from '../../lib/stage'
import { Button, Dialog, EmptyState, MenuTrigger, Select, Spinner, askConfirm, type MenuEntry } from '../../ui'
import { Combobox } from '../../ui/index'
import { Badges } from './Badges'
import { ListError } from './ListError'
import { PrDetailView } from './PrDetail'
import { pullsApi, type Lists } from './api'
import { DEFAULT_FILTERS, SORTS, distinct, loadViews, matches, mergeRisk, pastedPr, sameFilters, sortRows, type Filters, type Group, type Row, type SavedView } from './model'
import { t } from '../../../../shared/i18n'
import './pulls.css'

const VIEWS = 'tabs.pulls.views'
const GROUPS: { id: Group; title: string }[] = [{ id: 'review', get title() { return t('Review requested') } }, { id: 'authored', get title() { return t('Authored') } }, { id: 'others', get title() { return t('Others') } }]
const opt = (label: string, rest: string[]) => [{ value: 'any', label }, ...rest.map((v) => ({ value: v, label: v }))]

/** Save-view name prompt (a free name, so a text field is right here). */
function NameDialog({ initial, onSave, onClose }: { initial: string; onSave(name: string): void; onClose(): void }) {
  const [name, setName] = useState(initial)
  return (
    <Dialog title={t('Save current view')} size="sm" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>{t('Save')}</Button></>}>
      <input className="input" aria-label={t('View name')} autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) onSave(name.trim()) }} />
    </Dialog>
  )
}

const HOST_LABEL = { gitlab: 'GitLab', azure: 'Azure DevOps', forgejo: 'Forgejo' } as const
function PrRow({ r, picked, busy, run, open, onShiftDown, onEnter }: { r: Row; picked: boolean; busy: boolean; run(r: Row, a: 'merge' | 'ready' | 'close' | 'reopen'): void; open(): void; onShiftDown(): void; onEnter(): void }) {
  const risk = mergeRisk(r).replace(/\. $/, '') // why it is not ready to merge; its own page still can, after a warning
  return (
    <div className="pr-row" data-picked={picked || undefined} onPointerDown={(e) => { if (e.shiftKey && r.state === 'open') { e.preventDefault(); onShiftDown() } }} onPointerEnter={onEnter}>
      <Button variant="ghost" className="pr-main" onClick={open}>
        <span className="pr-title"><span>{r.title}</span><Badges r={r} /></span>
        <span className="pr-meta">{t('{v0}{repo} #{number} by {author}{v4}', { v0: r.host ? `${HOST_LABEL[r.host]} (unverified) ` : '', repo: r.repo, number: r.number, author: r.author, v4: r.labels.length ? ` - ${r.labels.join(', ')}` : '' })}</span>
      </Button>
      <div className="pr-acts">
        {!r.host && r.state === 'open' && !r.draft && <Button size="sm" variant="secondary" disabled={busy || !!risk} tip={risk || undefined} onClick={() => run(r, 'merge')}>{t('Merge')}</Button>}
        {!r.host && r.state === 'open' && r.draft && <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(r, 'ready')}>{t('Ready')}</Button>}
        {!r.host && r.state === 'open' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(r, 'close')}>{t('Close')}</Button>}
        {!r.host && r.state === 'closed' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(r, 'reopen')}>{t('Reopen')}</Button>}
      </div>
    </div>
  )
}

/** Pull requests across repos (GitHub through gh): grouped, filtered and sorted, with saved views, row actions and a detail page. */
function PullsTab({ tab, setTitle }: TabViewProps) {
  const { toast } = useApp()
  const [data, setData] = useState<Lists | null>(null)
  const [err, setErr] = useState('')
  const [f, setF] = useState<Filters>(DEFAULT_FILTERS)
  const [views, setViews] = useState(() => loadViews(localStorage.getItem(VIEWS)))
  const [activeView, setActiveView] = useState('')
  const [naming, setNaming] = useState(false)
  const [open, setOpen] = useState(tab.ref.startsWith('https://') ? tab.ref : '')
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<string[] | null>(null) // Shift-drag: rows to close
  const dragging = useRef(false)
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }))
  const load = useCallback((state = f.state) => pullsApi.list(state).then((l) => { setData(l); setErr('') }).catch((e) => setErr(errText(e))), [f.state]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(f.state) }, [f.state]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) setTitle('Pull requests') }, [open, setTitle])
  const all = useMemo(() => (data ? [...data.review, ...data.authored, ...data.others] : []), [data])
  const groups = useMemo(() => GROUPS.filter((g) => f.involvement === 'all' || f.involvement === g.id).map((g) => ({ ...g, rows: sortRows((data?.[g.id] ?? []).filter((r) => matches(r, f)), f.sort, data?.me ?? '') })), [data, f])
  const shown = groups.reduce((n, g) => n + g.rows.length, 0)

  const clear = () => { setF(DEFAULT_FILTERS); setActiveView('') }
  const filtered = !sameFilters({ ...f, sort: DEFAULT_FILTERS.sort }, DEFAULT_FILTERS)
  // A pasted pull request address opens it.
  const onQuery = (q: string) => { const u = pastedPr(q); if (u) { setOpen(u); return } set({ q }) }

  const saveViews = (v: SavedView[]) => { setViews(v); localStorage.setItem(VIEWS, JSON.stringify(v)) }
  const cur = views.find((v) => v.id === activeView)
  const viewItems: MenuEntry[] = [
    ...views.map((v) => ({ label: v.name, checked: v.id === activeView, onSelect: () => { setActiveView(v.id); setF(v.filters) } })),
    ...(views.length ? ['sep' as const] : []),
    { label: t('Save current view...'), onSelect: () => setNaming(true) },
    ...(cur ? [{ label: `Update "${cur.name}"`, disabled: sameFilters(cur.filters, f), onSelect: () => saveViews(views.map((v) => (v.id === cur.id ? { ...v, filters: f } : v))) }, { label: `Delete "${cur.name}"`, danger: true, onSelect: () => { saveViews(views.filter((v) => v.id !== cur.id)); setActiveView('') } }] : []),
  ]

  const rowAction = async (r: Row, a: 'merge' | 'ready' | 'close' | 'reopen') => {
    let sha: string | undefined // the head at the moment the owner is asked: the merge is for that commit
    if (a === 'merge') { try { sha = (await pullsApi.head(r.url)).sha } catch (e) { return toast(errText(e)) } }
    const title = a === 'merge' ? `${mergeRisk(r)}Merge #${r.number} (${r.title}) now?` : a === 'close' ? `Close #${r.number} (${r.title})?` : ''
    if (title && !(await askConfirm({ title, confirmLabel: a === 'merge' ? 'Merge' : 'Close', danger: a === 'close' }))) return
    setBusy(true)
    try { await pullsApi.act(r.url, a === 'merge' ? { action: a, sha } : { action: a }); load() } catch (e) { toast(errText(e)) } finally { setBusy(false) }
  }
  // Shift-drag across rows closes several at once; Escape cancels.
  useEffect(() => {
    if (!picked) return
    const up = async () => {
      dragging.current = false
      const urls = picked; setPicked(null)
      if (urls.length && await askConfirm({ title: `Close ${urls.length} pull request${urls.length === 1 ? '' : 's'}?`, confirmLabel: t('Close'), danger: true })) {
        setBusy(true)
        for (const u of urls) await pullsApi.act(u, { action: 'close' }).catch((e) => toast(errText(e)))
        setBusy(false); load()
      }
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { dragging.current = false; setPicked(null) } }
    window.addEventListener('pointerup', up, { once: true }); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('pointerup', up); window.removeEventListener('keydown', esc) }
  }, [picked]) // eslint-disable-line react-hooks/exhaustive-deps

  if (open) return <div className="pr" data-testid="pulls-page"><PrDetailView url={open} go={setOpen} back={() => { setOpen(''); load() }} toast={toast} /></div>
  return (
    <div className="pr" data-testid="pulls-page">
      {naming && <NameDialog initial={f.q || SORTS.find((s) => s.value === f.sort)!.label} onClose={() => setNaming(false)} onSave={(name) => { const v = { id: `${Date.now()}`, name, filters: f }; saveViews([...views, v]); setActiveView(v.id); setNaming(false) }} />}
      {!err && <><div className="pr-bar">
        <input className="input grow" aria-label={t('Search pull requests')} placeholder={t('Search, label:bug, author:me, is:draft, or paste a pull request address')} value={f.q} onChange={(e) => onQuery(e.target.value)} />
        <Select label={t('Sort')} value={f.sort} options={SORTS} onChange={(v) => set({ sort: v as Filters['sort'] })} />
        <MenuTrigger label={t('Saved views')} items={viewItems}>{(p) => <Button size="sm" variant="secondary" {...p}>{cur ? cur.name : t('Views')}</Button>}</MenuTrigger>
        <Button size="sm" variant="secondary" onClick={() => load()}>{t('Refresh')}</Button>
      </div>
      <div className="pr-bar">
        <Select label={t('State')} value={f.state} options={[{ value: 'open', label: t('Open') }, { value: 'closed', label: t('Closed') }, { value: 'merged', label: t('Merged') }, { value: 'all', label: t('All states') }]} onChange={(v) => set({ state: v as Filters['state'] })} />
        <Select label={t('Involvement')} value={f.involvement} options={[{ value: 'all', label: t('All involvement') }, ...GROUPS.map((g) => ({ value: g.id, label: g.title }))]} onChange={(v) => set({ involvement: v as Filters['involvement'] })} />
        <Select label={t('Drafts')} value={f.drafts} options={[{ value: 'all', label: t('Drafts and ready') }, { value: 'hide', label: t('Hide drafts') }, { value: 'only', label: t('Only drafts') }]} onChange={(v) => set({ drafts: v as Filters['drafts'] })} />
        <Select label={t('Review state')} value={f.review} options={[{ value: 'any', label: t('Any review state') }, { value: 'approved', label: t('Approved') }, { value: 'changes requested', label: t('Changes requested') }, { value: 'review required', label: t('Review required') }]} onChange={(v) => set({ review: v })} />
        <Select label={t('Checks')} value={f.checks} options={[{ value: 'any', label: t('Any checks') }, { value: 'passed', label: t('Passed') }, { value: 'failed', label: t('Failed') }, { value: 'pending', label: t('Pending') }, { value: 'none', label: t('No checks') }]} onChange={(v) => set({ checks: v })} />
        <Combobox label={t('Label')} value={f.label} options={opt('Any label', distinct(all, (r) => r.labels))} onChange={(v) => set({ label: v })} />
        <Combobox label={t('Author')} value={f.author} options={opt('Any author', distinct(all, (r) => [r.author]))} onChange={(v) => set({ author: v })} />
        {!sameFilters(f, DEFAULT_FILTERS) && <Button size="sm" variant="ghost" onClick={clear}>{t('Clear')}</Button>}
      </div></>}
      <div className="pr-body">
        {err ? <ListError title={t('Could not read pull requests')} err={err} retry={() => load()} />
          : !data ? <Spinner />
          : shown === 0 ? (filtered ? <EmptyState title={t('Nothing matches these filters')} action={<Button onClick={clear}>{t('Clear filters')}</Button>} /> : <EmptyState title={t('No open pull requests')} />)
          : groups.filter((g) => g.rows.length).map((g) => (
            <section key={g.id} className="pr-group" aria-label={g.title}>
              <h4>{g.title} ({g.rows.length})</h4>
              {g.rows.map((r) => (
                <PrRow key={r.url} r={r} busy={busy} picked={!!picked?.includes(r.url)} run={(row, a) => void rowAction(row, a)} open={() => (r.host ? void window.desktop.openExternal(r.url).catch(() => {}) : setOpen(r.url))}
                  onShiftDown={() => { dragging.current = true; setPicked([r.url]) }} onEnter={() => { if (dragging.current && r.state === 'open') setPicked((p) => (p && !p.includes(r.url) ? [...p, r.url] : p)) }} />
              ))}
            </section>
          ))}
      </div>
    </div>
  )
}

export function PullsLauncher({ agentId }: { agentId?: string }) {
  if (!agentId) return null
  return (
    <Button variant="ghost" className="pane-row" data-testid="bot-pulls" aria-label={t('Open pull requests')} title={t('Your pull requests across repos, with merge, ready and close as your own presses. Reads through gh on this computer.')} onClick={() => openItem({ kind: 'pulls', ref: 'all', botId: agentId, title: t('Pull requests') }, { beside: true })}>
      <Icon name="branch" size={16} /><span className="grow">{t('Pull requests')}</span><Icon name="chevron" size={14} />
    </Button>
  )
}

registerTabKind({ kind: 'pulls', scope: 'coding', icon: 'branch', title: (t) => t.title || 'Pull requests', component: PullsTab })
