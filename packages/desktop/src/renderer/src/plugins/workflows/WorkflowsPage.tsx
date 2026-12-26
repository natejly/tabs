import type { WorkflowRunRow, WorkflowRunView, WorkflowServer, WorkflowsView } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { req } from '../../api'
import { useApp } from '../../context'
import { openItem } from '../../lib/stage'
import { ErrorBanner } from '../../pages/common'
import { Banner, Button, Select, SegmentedControl, Switch } from '../../ui'
import { useEvents } from '../../useEvents'
import { useStreamActive } from '../../components/KeepAlive'
import { Chip, Meta, Row } from '../../widgets/kit'
import { FreeAnswer } from './FreeAnswer'
import { Definitions } from './Definitions'
import { answerBody, keyOf, linkOf, needKind, NEED_KINDS, NO_FILTERS, reasonTarget, runRef, selectAfter, serverQuery, STATUS, visibleRuns, when, type Filters, type NeedKind } from './lib'
import { RunPane } from './RunPane'
import { t } from '../../../../shared/i18n'

type Tab = 'needs' | 'all' | 'defs'
const TABS: { value: Tab; label: string }[] = [{ value: 'needs', get label() { return t('Needs you') } }, { value: 'all', get label() { return t('All runs') } }, { value: 'defs', get label() { return t('Definitions') } }]
const KIND_LABEL: Record<NeedKind, string> = { question: 'Question', failed: 'Failed', paused: 'Paused' }

/** Settings > Labs > Workflows: what needs the owner, every run with a side pane, and the Definitions editor. A view over the same runs and chat cards. */
export function WorkflowsPage({ onBack }: { onBack(): void }) {
  const [tab, setTab] = useState<Tab>('needs')
  const { selected, navigate } = useApp()
  const [runs, setRuns] = useState<WorkflowRunRow[] | null>(null)
  const [servers, setServers] = useState<WorkflowServer[]>([])
  const [server, setServer] = useState('this')
  const [reasonFor, setReasonFor] = useState<string | null>(null)
  const reasonEl = useRef<HTMLInputElement | null>(null), paneReason = useRef<HTMLInputElement | null>(null) // the open run is answered in the pane, any other in its row
  const [view, setView] = useState<WorkflowsView | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [f, setF] = useState<Filters>(NO_FILTERS)
  const [sel, setSel] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [detail, setDetail] = useState<(WorkflowRunView & Partial<Pick<WorkflowRunRow, 'server'>>) | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const reasonText = useRef('')
  const [busy, setBusy] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const load = useCallback(() => {
    Promise.all([req<WorkflowRunRow[]>('GET', `/api/workflows/runs?server=${encodeURIComponent(server)}`), req<WorkflowsView>('GET', '/api/workflows'), req<WorkflowServer[]>('GET', '/api/workflows/servers')]).then(([r, v, sv]) => { setRuns(r); setView(v); setServers(sv); setErr(null) }).catch(setErr)
  }, [server])
  useEffect(() => { setRuns(null); setOpenId(null); load() }, [load])
  useEffect(() => { if (server === 'this') return; const t = setInterval(load, 15_000); return () => clearInterval(t) }, [server, load]) // a linked computer sends no live events: ask again
  const serverOf = useCallback((id: string): string | undefined => runs?.find((r) => r.id === id)?.server?.id, [runs])
  const loadDetail = useCallback((id: string) => { req<WorkflowRunView>('GET', `/api/workflows/runs/${id}${serverQuery(serverOf(id))}`).then((d) => setDetail({ ...d, server: runs?.find((r) => r.id === id)?.server })).catch(setErr) }, [serverOf, runs])
  useEffect(() => { if (openId) loadDetail(openId); else setDetail(null) }, [openId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEvents({
    enabled: useStreamActive(),
    onOpen: load,
    onMessage: (m) => {
      if (m.channel !== 'workflows') return
      const r = m.data as WorkflowRunRow
      if (server !== 'this') { load(); return } // the merged lists carry computer labels: take the server's own copy
      setRuns((p) => (p ? (p.some((x) => x.id === r.id) ? p.map((x) => (x.id === r.id ? { ...r, server: x.server } : x)) : [r, ...p]) : p))
      if (r.id === openId) loadDetail(r.id)
    },
  }, [openId, server, load])

  const shown = useMemo(() => visibleRuns(runs ?? [], f, tab === 'needs' ? 'needs' : 'all'), [runs, f, tab])
  const ids = shown.map((r) => r.id)
  const prevIds = useRef<string[]>([])
  useEffect(() => { setSel((cur) => selectAfter(prevIds.current, ids, cur)); prevIds.current = ids }, [ids.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = shown.find((r) => r.id === sel) ?? null
  useEffect(() => { setPick(null); setReasonFor(null); reasonText.current = '' }, [sel])

  const act = (p: Promise<unknown>) => { setBusy(true); p.then(() => setErr(null)).catch(setErr).finally(() => { setBusy(false); load(); if (openId) loadDetail(openId) }) }
  const at = (r: WorkflowRunRow) => `/api/workflows/runs/${r.id}`, q = (r: WorkflowRunRow) => serverQuery(r.server?.id)
  const answer = (r: WorkflowRunRow, choice: string | null, reason?: string) => { if (r.waiting) { act(req('POST', `${at(r)}/answer${q(r)}`, answerBody(r.waiting.name, choice, reason))); setReasonFor(null); reasonText.current = '' } }
  const resume = (r: WorkflowRunRow) => act(req('POST', `${at(r)}/resume${q(r)}`))
  const cancel = (r: WorkflowRunRow) => act(req('POST', `${at(r)}/cancel${q(r)}`))
  const setMode = (workflow: string, mode: 'ask' | 'auto_accept_edits' | 'full_access') => act(req('PUT', `/api/workflows/modes/${encodeURIComponent(workflow)}`, { mode }))
  const openTab = (r: WorkflowRunRow) => { const id = selected?.id; if (!id) return; navigate('chat'); setTimeout(() => openItem({ kind: 'workflow', ref: runRef(r), botId: id, title: r.title ?? r.workflow }, { beside: true }), 60) }

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || tab === 'defs') return
    const k = keyOf(e)
    if (!k) return
    if (k.act === 'move') { const i = Math.max(0, ids.indexOf(sel ?? '')) + (sel ? k.by : 0); setSel(ids[Math.min(Math.max(i, 0), ids.length - 1)] ?? null) }
    else if (k.act === 'pick') { const o = cur?.waiting?.options?.[k.n - 1]; if (o) setPick(o) }
    else if (k.act === 'answer') { if (cur && pick && needKind(cur) === 'question') answer(cur, pick, cur.id === openId ? paneReason.current?.value : reasonText.current) }
    else if (k.act === 'reason') { const what = reasonTarget(cur); if (what === 'resume') resume(cur!); else if (what === 'reason' && cur!.id === openId) paneReason.current?.focus(); else if (what === 'reason') { setReasonFor(cur!.id); setTimeout(() => reasonEl.current?.focus(), 0) } else return }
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
      {tab === 'defs' ? <Definitions view={view} onChanged={load} onStarted={(r) => { setTab('all'); setF(NO_FILTERS); load(); setSel(r.id); setOpenId(r.id) }} /> : (
        <>
          <div className="wf-filters">
            <input ref={search} className="input" aria-label={t('Filter runs')} placeholder={t('Filter (press /)')} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { setF({ ...f, text: '' }); e.currentTarget.blur(); root.current?.focus() } }} />
            <Select label={t('Workflow')} value={f.workflow} options={[{ value: '', label: t('All workflows') }, ...names.map((n) => ({ value: n, label: n }))]} onChange={(v) => setF({ ...f, workflow: v })} />
            {tab === 'needs' && <Select label={t('Kind')} value={f.kind} options={NEED_KINDS.map((k) => ({ value: k.id, label: k.label }))} onChange={(v) => setF({ ...f, kind: v as Filters['kind'] })} />}
            <Select label={t('Order')} value={f.order} options={[{ value: 'newest', label: t('Newest first') }, { value: 'oldest', label: t('Oldest first') }]} onChange={(v) => setF({ ...f, order: v as Filters['order'] })} />
            <Select label={t('Server')} value={server} options={[...servers.map((s) => ({ value: s.id, label: s.self ? t('This server') : `${s.label}${s.online ? '' : t(' (offline)')}` })), ...(servers.length > 1 ? [{ value: 'all', label: t('All servers') }] : [])]} onChange={setServer} />
            <Switch checked={f.skipped} label={t('Show skipped runs')} showLabel onChange={(v) => setF({ ...f, skipped: v })} />
          </div>
          <div className={openId ? 'wf-body open' : 'wf-body'}>
            <ul className="list wf-list" role="listbox" aria-keyshortcuts="J K O L R" aria-label={tab === 'needs' ? t('Needs you') : t('All runs')} tabIndex={0}>
              {runs && shown.length === 0 && <li className="hint">{tab === 'needs' ? t('Nothing needs you.') : t('No runs match.')}</li>}
              {shown.map((r) => {
                const nk = needKind(r), s = STATUS[r.status], on = r.id === sel, inPane = r.id === openId && !!detail
                return (
                  <li key={r.id} role="option" aria-selected={on} className={on ? 'wf-row on' : 'wf-row'} onClick={() => { setSel(r.id); setOpenId(r.id) }}>
                    <Row><strong className="wg-title truncate grow">{r.title ?? r.workflow}</strong>{nk ? <Chip tone="warn">{KIND_LABEL[nk]}</Chip> : <Chip tone={s.tone}>{s.label}</Chip>}</Row>
                    <Meta>{r.server && server === 'all' ? `${r.server.label} · ` : ''}{r.workflow} v{r.version} · {when(r.startedAt)}{r.subject ? ` · ${r.subject}` : ''}</Meta>
                    {nk === 'question' && r.waiting && !inPane && (
                      <>
                        <Meta>{r.waiting.text}</Meta>
                        {reasonFor === r.id && <input ref={reasonEl} className="input" aria-label={t('Reason (optional)')} placeholder={t('Reason, then press Enter to send the picked answer')} maxLength={500} onClick={(e) => e.stopPropagation()} onChange={(e) => { reasonText.current = e.target.value }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && pick) answer(r, pick, reasonText.current); if (e.key === 'Escape') { setReasonFor(null); root.current?.focus() } }} />}
                        <div className="wg-actions">
                          {!r.waiting.options?.length && <FreeAnswer disabled={busy} onSend={(c) => answer(r, c, reasonFor === r.id ? reasonText.current : undefined)} />}
                          {(r.waiting.options ?? []).map((o, i) => <Button key={o} size="sm" variant={on && pick === o ? 'primary' : undefined} tip={t('Answer {o}', { o })} shortcut={`${i + 1} ↵`} disabled={busy} onClick={(e) => { e.stopPropagation(); answer(r, o, reasonFor === r.id ? reasonText.current : undefined) }}>{`${i + 1}  ${o}`}</Button>)}
                          <Button size="sm" variant="ghost" disabled={busy} onClick={(e) => { e.stopPropagation(); answer(r, null) }}>{t('Withdraw')}</Button>
                        </div>
                      </>
                    )}
                    {r.error && !inPane && (nk === 'failed' || nk === 'paused') && <Meta>{r.error}</Meta>}
                    {!inPane && (nk === 'failed' || nk === 'paused') && <div className="wg-actions"><Button size="sm" variant="primary" tip={t('Resume')} shortcut="R" disabled={busy} onClick={(e) => { e.stopPropagation(); resume(r) }}>{t('Resume')}</Button></div>}
                  </li>
                )
              })}
            </ul>
            {openId && detail && <RunPane run={detail} busy={busy} onResume={() => resume(detail)} onCancel={() => cancel(detail)} onClose={() => setOpenId(null)} onAnswer={(c, why) => answer(detail, c, why)} onOpenTab={() => openTab(detail)} pick={detail.id === sel ? pick : null} reasonRef={(el) => { paneReason.current = el }} access={detail.server && detail.server.id !== 'this' ? undefined : { value: view?.modes[detail.workflow] ?? 'ask', onChange: (m) => setMode(detail.workflow, m) }} />}
          </div>
        </>
      )}
    </div>
  )
}
