import type { WorkflowRun, WorkflowRunView, WorkflowsView } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { req } from '../../api'
import { ErrorBanner } from '../../pages/common'
import { Banner, Button, Select, SegmentedControl, Switch } from '../../ui'
import { useEvents } from '../../useEvents'
import { Chip, Meta, Row } from '../../widgets/kit'
import { FreeAnswer } from './FreeAnswer'
import { Definitions } from './Definitions'
import { keyOf, linkOf, needKind, NEED_KINDS, NO_FILTERS, selectAfter, STATUS, visibleRuns, when, type Filters, type NeedKind } from './lib'
import { RunPane } from './RunPane'
import { t } from '../../../../shared/i18n'

type Tab = 'needs' | 'all' | 'defs'
const TABS: { value: Tab; label: string }[] = [{ value: 'needs', get label() { return t('Needs you') } }, { value: 'all', get label() { return t('All runs') } }, { value: 'defs', get label() { return t('Definitions') } }]
const KIND_LABEL: Record<NeedKind, string> = { question: 'Question', failed: 'Failed', paused: 'Paused' }

/** Settings > Labs > Workflows: what needs the owner, every run with a side pane, and the Definitions editor. A view over the same runs and chat cards. */
export function WorkflowsPage({ onBack }: { onBack(): void }) {
  const [tab, setTab] = useState<Tab>('needs')
  const [runs, setRuns] = useState<WorkflowRun[] | null>(null)
  const [view, setView] = useState<WorkflowsView | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [f, setF] = useState<Filters>(NO_FILTERS)
  const [sel, setSel] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [detail, setDetail] = useState<WorkflowRunView | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const load = useCallback(() => {
    Promise.all([req<WorkflowRun[]>('GET', '/api/workflows/runs'), req<WorkflowsView>('GET', '/api/workflows')]).then(([r, v]) => { setRuns(r); setView(v); setErr(null) }).catch(setErr)
  }, [])
  useEffect(load, [load])
  const loadDetail = useCallback((id: string) => { req<WorkflowRunView>('GET', `/api/workflows/runs/${id}`).then(setDetail).catch(setErr) }, [])
  useEffect(() => { if (openId) loadDetail(openId); else setDetail(null) }, [openId, loadDetail])
  useEvents({
    onOpen: load,
    onMessage: (m) => {
      if (m.channel !== 'workflows') return
      const r = m.data as WorkflowRun
      setRuns((p) => (p ? (p.some((x) => x.id === r.id) ? p.map((x) => (x.id === r.id ? r : x)) : [r, ...p]) : p))
      if (r.id === openId) loadDetail(r.id)
    },
  }, [openId])

  const shown = useMemo(() => visibleRuns(runs ?? [], f, tab === 'needs' ? 'needs' : 'all'), [runs, f, tab])
  const ids = shown.map((r) => r.id)
  const prevIds = useRef<string[]>([])
  useEffect(() => { setSel((cur) => selectAfter(prevIds.current, ids, cur)); prevIds.current = ids }, [ids.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = shown.find((r) => r.id === sel) ?? null
  useEffect(() => setPick(null), [sel])

  const act = (p: Promise<unknown>) => { setBusy(true); p.then(() => setErr(null)).catch(setErr).finally(() => { setBusy(false); load(); if (openId) loadDetail(openId) }) }
  const answer = (r: WorkflowRun, choice: string | null) => r.waiting && act(req('POST', `/api/workflows/runs/${r.id}/answer`, { name: r.waiting.name, choice }))
  const resume = (r: WorkflowRun) => act(req('POST', `/api/workflows/runs/${r.id}/resume`))
  const cancel = (r: WorkflowRun) => act(req('POST', `/api/workflows/runs/${r.id}/cancel`))

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || tab === 'defs') return
    const k = keyOf(e)
    if (!k) return
    if (k.act === 'move') { const i = Math.max(0, ids.indexOf(sel ?? '')) + (sel ? k.by : 0); setSel(ids[Math.min(Math.max(i, 0), ids.length - 1)] ?? null) }
    else if (k.act === 'pick') { const o = cur?.waiting?.options?.[k.n - 1]; if (o) setPick(o) }
    else if (k.act === 'answer') { if (cur && pick && needKind(cur) === 'question') answer(cur, pick) }
    else if (k.act === 'resume') { if (cur && (cur.status === 'failed' || cur.status === 'paused' || cur.status === 'stopped')) resume(cur) }
    else if (k.act === 'link') { const u = cur && linkOf(cur); if (u) void window.desktop.openExternal?.(u) }
    else if (k.act === 'open') { if (cur) setOpenId(cur.id) }
    else if (k.act === 'filter') search.current?.focus()
    else return
    e.preventDefault()
  }
  const names = [...new Set((view?.definitions.map((d) => d.name) ?? []).concat((runs ?? []).map((r) => r.workflow)))].sort()
  const needsCount = (runs ?? []).filter((r) => needKind(r) !== null).length

  return (
    <div className="wf" ref={root} onKeyDown={onKey}>
      <Row>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>{t('Back to Labs')}</Button>
        <h2 className="sec-title grow">{t('Workflows')}</h2>
        <SegmentedControl<Tab> label={t('Workflows view')} value={tab} options={TABS.map((t) => ({ value: t.value, label: t.value === 'needs' && needsCount ? `${t.label} (${needsCount})` : t.label }))} onChange={setTab} />
      </Row>
      <ErrorBanner error={err} onRetry={load} />
      {view && !view.enabled && <Banner kind="warn">{t('Workflows are off. Turn them on in Settings > Labs; runs stay paused until then.')}</Banner>}
      {tab === 'defs' ? <Definitions view={view} onChanged={load} /> : (
        <>
          <div className="wf-filters">
            <input ref={search} className="input" aria-label={t('Filter runs')} placeholder={t('Filter (press /)')} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { setF({ ...f, text: '' }); e.currentTarget.blur(); root.current?.focus() } }} />
            <Select label={t('Workflow')} value={f.workflow} options={[{ value: '', label: t('All workflows') }, ...names.map((n) => ({ value: n, label: n }))]} onChange={(v) => setF({ ...f, workflow: v })} />
            {tab === 'needs' && <Select label={t('Kind')} value={f.kind} options={NEED_KINDS.map((k) => ({ value: k.id, label: k.label }))} onChange={(v) => setF({ ...f, kind: v as Filters['kind'] })} />}
            <Select label={t('Order')} value={f.order} options={[{ value: 'newest', label: t('Newest first') }, { value: 'oldest', label: t('Oldest first') }]} onChange={(v) => setF({ ...f, order: v as Filters['order'] })} />
            <Select label={t('Server')} value="this" options={[{ value: 'this', label: t('This server') }]} onChange={() => {}} />
            <Switch checked={f.skipped} label={t('Show skipped runs')} showLabel onChange={(v) => setF({ ...f, skipped: v })} />
          </div>
          <p className="hint">{t('J and K move, 1 to 9 pick an answer and Enter sends it, R resumes, L opens the linked page, O opens the run, / filters.')}</p>
          <div className={openId ? 'wf-body open' : 'wf-body'}>
            <ul className="list wf-list" role="listbox" aria-label={tab === 'needs' ? t('Needs you') : t('All runs')} tabIndex={0}>
              {runs && shown.length === 0 && <li className="hint">{tab === 'needs' ? t('Nothing needs you.') : t('No runs match.')}</li>}
              {shown.map((r) => {
                const nk = needKind(r), s = STATUS[r.status], on = r.id === sel
                return (
                  <li key={r.id} role="option" aria-selected={on} className={on ? 'wf-row on' : 'wf-row'} onClick={() => { setSel(r.id); setOpenId(r.id) }}>
                    <Row><strong className="wg-title truncate grow">{r.title ?? r.workflow}</strong>{nk ? <Chip tone="warn">{KIND_LABEL[nk]}</Chip> : <Chip tone={s.tone}>{s.label}</Chip>}</Row>
                    <Meta>{r.workflow} v{r.version} · {when(r.startedAt)}{r.subject ? ` · ${r.subject}` : ''}</Meta>
                    {nk === 'question' && r.waiting && (
                      <>
                        <Meta>{r.waiting.text}</Meta>
                        <div className="wg-actions">
                          {!r.waiting.options?.length && <FreeAnswer disabled={busy} onSend={(c) => answer(r, c)} />}
                          {(r.waiting.options ?? []).map((o, i) => <Button key={o} size="sm" variant={on && pick === o ? 'primary' : undefined} disabled={busy} onClick={(e) => { e.stopPropagation(); answer(r, o) }}>{`${i + 1}  ${o}`}</Button>)}
                          <Button size="sm" variant="ghost" disabled={busy} onClick={(e) => { e.stopPropagation(); answer(r, null) }}>{t('Withdraw')}</Button>
                        </div>
                      </>
                    )}
                    {r.error && (nk === 'failed' || nk === 'paused') && <Meta>{r.error}</Meta>}
                    {(nk === 'failed' || nk === 'paused') && <div className="wg-actions"><Button size="sm" variant="primary" disabled={busy} onClick={(e) => { e.stopPropagation(); resume(r) }}>{t('Resume')}</Button></div>}
                  </li>
                )
              })}
            </ul>
            {openId && detail && <RunPane run={detail} busy={busy} onResume={() => resume(detail)} onCancel={() => cancel(detail)} onClose={() => setOpenId(null)} />}
          </div>
        </>
      )}
    </div>
  )
}
