import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { afterMemoryAdd, memoryBytes, memoryOver, MEMORY_MAX, asViewLine, filterSummary, lineMatches, memoriesFromBody, memoryMeta, rangeLabel, summaryTree, treeFromBody, visibleConflicts, type MemoryViewLine, type SummaryBranch, type SummaryNode } from '../../lib/memoryView'
import { ErrorBanner, Sec } from '../../pages/common'
import { rowShown } from '../../pages/settingRow'
import { LocalFallbackHint, SearchModelStatus } from '../../components/LocalFallbacks'
import { Field, Button, Checkbox } from '../../ui'
import { deleteMemoryUndoable } from '../../lib/trashActions'
import { t } from '../../../../shared/i18n'
import { ImportMemories } from './ImportMemories'

/** Corrections are memories the Bot wrote when you corrected it. */
const CORRECTION = 'Correction: '

/** What one Bot remembers (the Bot editor's Memory tab), and the notes shared by every Bot. */
export function MemoryPage({ botId }: { botId: string }) {
  const [q, setQ] = useState('')
  const [show, setShow] = useState<'all' | 'corrections'>('all')
  const [own, setOwn] = useState<MemoryViewLine[] | null>(null)
  const [shared, setShared] = useState<MemoryViewLine[]>([])
  const [ownTree, setOwnTree] = useState<SummaryNode[] | null | undefined>(undefined)
  const [sharedTree, setSharedTree] = useState<SummaryNode[] | null | undefined>(undefined)
  const [err, setErr] = useState<unknown>(null)
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null)
  const load = useCallback(() => {
    if (!botId) return
    Promise.all([api.memoryBody(botId), api.memoryBody(undefined, 'owner'), api.memoryTree(botId).catch(() => null), api.memoryTree(undefined, 'owner').catch(() => null)]).then(([o, s, ot, st]) => {
      setOwn(memoriesFromBody(o).map(asViewLine)); setShared(memoriesFromBody(s).map(asViewLine))
      setOwnTree(treeFromBody(ot)); setSharedTree(treeFromBody(st))
      setErr(null)
    }).catch(setErr)
  }, [botId])
  useEffect(() => { setOwn(null); setOwnTree(undefined); setSharedTree(undefined); setEdit(null); load() }, [load])
  const save = async () => {
    if (!edit?.text.trim() || memoryOver(edit.text)) return
    try { await api.updateMemory(edit.id, edit.text.trim()); setEdit(null); load() } catch (e) { setErr(e) }
  }
  const del = async (rowId: string) => {
    const row = [...(own ?? []), ...shared].find((r) => r.id === rowId)
    if (!row) return
    try { await deleteMemoryUndoable(row, load) } catch (e) { setErr(e) }
  }
  const rows = [...(own ?? []), ...shared]
  const corr = show === 'corrections'
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {(
        <>
          <Field setting="memory.corrections" label={t('Show')}>{(fid) => (
            <>
              <select id={fid} value={show} onChange={(e) => setShow(e.target.value as 'all' | 'corrections')}>
                <option value="all">{t('All memories')}</option>
                <option value="corrections">{t('Corrections only')}</option>
              </select>
              {show === 'corrections' && <span className="hint">{t('What this Bot picked up from you in chat. It applies them next time.')}</span>}
            </>
          )}</Field>
          <AddMemory botId={botId} onAdded={load} onError={setErr} />
          <ImportMemories botId={botId} onAdded={load} />
          <input data-setting="memory.search" className="input" type="search" placeholder={t('Search memories')} aria-label={t('Search memories')} value={q} onChange={(e) => setQ(e.target.value)} />
          <MemoryList setting="memory.this-bot" title={corr ? t('Corrections') : t('This Bot')} rows={corr && own ? own.filter((r) => r.text.startsWith(CORRECTION)) : own} q={q} edit={edit} setEdit={setEdit} save={save} del={del} />
          {!corr && <MemoryList setting="memory.shared" title={t('Shared with every Bot')} rows={shared} q={q} edit={edit} setEdit={setEdit} save={save} del={del} />}
        </>
      )}
      <LocalFallbackHint feature="search" />
    </>
  )
}

/** Dev mode, Agent tuning: conversation summaries (of the selected or main Bot) and the search model. */
export function MemoryTuning() {
  const { agents, selected } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const botId = (selected?.kind === 'bot' ? selected.id : bots.find((b) => b.isMain)?.id ?? bots[0]?.id) ?? ''
  const [own, setOwn] = useState<SummaryNode[] | null | undefined>(undefined)
  const [shared, setShared] = useState<SummaryNode[] | null | undefined>(undefined)
  useEffect(() => {
    if (!botId) return
    Promise.all([api.memoryTree(botId), api.memoryTree(undefined, 'owner')]).then(([o, s]) => { setOwn(treeFromBody(o)); setShared(treeFromBody(s)) }).catch(() => {})
  }, [botId])
  return (
    <Sec title={t('Memory')}>
      {own !== undefined && shared !== undefined && <Summaries setting="memory.summaries" own={own} shared={shared} q="" />}
      <SearchModelStatus />
    </Sec>
  )
}

/** An owner-written note for this Bot (or every Bot): same route as the Bot's own memory_note, one line. */
function AddMemory({ botId, onAdded, onError }: { botId: string; onAdded(): void; onError(e: unknown): void }) {
  const [text, setText] = useState('')
  const [shared, setShared] = useState(false)
  const [busy, setBusy] = useState(false)
  const add = async () => {
    const t = text.trim()
    if (!t || busy) return
    setBusy(true)
    try { await api.remember(botId, t, shared); const f = afterMemoryAdd(); setText(f.text); setShared(f.shared); onAdded() } catch (e) { onError(e) } finally { setBusy(false) }
  }
  return (
    <form className="stack gap" onSubmit={(e) => { e.preventDefault(); void add() }}>
      <div className="row gap">
        <input className="input grow" aria-label={t('Add a memory')} placeholder={t('Add a memory')} maxLength={MEMORY_MAX} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="sm" disabled={!text.trim()} loading={busy}>{t('Add')}</Button>
      </div>
      <Checkbox checked={shared} onChange={setShared} label={t('Share with every Bot')} />
    </form>
  )
}

/** Long notes show three lines with a Show more toggle so they never run under the date and buttons. */
function MemoryText({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 120
  return (
    <span className="grow memory-text">
      <span className={long && !open ? 'memory-clamp' : undefined}>{text}</span>
      {long && <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Show less') : t('Show more')}</Button>}
    </span>
  )
}

function MemoryList({ setting, title, rows, q, edit, setEdit, save, del }: {
  setting: string
  title: string
  rows: MemoryViewLine[] | null
  q: string
  edit: { id: string; text: string } | null
  setEdit(v: { id: string; text: string } | null): void
  save(): Promise<void>
  del(id: string): Promise<void>
}) {
  const shown = (rows ?? []).filter((row) => lineMatches(row, q))
  return (
    <div className="stack gap" data-setting={setting}>
      <span className="item-title">{title}</span>
      {rows && rows.length === 0 && <span className="hint">{t('Nothing yet.')}</span>}
      {rows && rows.length > 0 && shown.length === 0 && <span className="hint">{t('No match')}</span>}
      <ul className="plain">
        {shown.map((row) => {
          const meta = memoryMeta(row)
          return (
            <li key={row.id} id={`memory-${row.id}`} className="row gap memory-row">
              {edit?.id === row.id ? (
                <>
                  <div className="stack grow memory-edit">
                    <input className="input" aria-label={`Edit memory: ${row.text.slice(0, 40)}`} maxLength={MEMORY_MAX} aria-invalid={memoryOver(edit.text) > 0 || undefined} aria-describedby={`memory-count-${row.id}`} value={edit.text} onChange={(e) => setEdit({ id: row.id, text: e.target.value })} />
                    <span id={`memory-count-${row.id}`} className={memoryOver(edit.text) ? 'error-text' : 'hint tnum'} role={memoryOver(edit.text) ? 'alert' : undefined}>
                      {memoryOver(edit.text) ? `${memoryOver(edit.text)} too many. A memory holds ${MEMORY_MAX} characters or fewer, so shorten it to save.` : `${memoryBytes(edit.text.trim())} / ${MEMORY_MAX}`}
                    </span>
                  </div>
                  <Button type="button" onClick={() => void save()} disabled={!edit.text.trim() || memoryOver(edit.text) > 0} size="sm">{t('Save')}</Button>
                  <Button type="button" onClick={() => setEdit(null)} variant="ghost" size="sm">{t('Cancel')}</Button>
                </>
              ) : (
                <>
                  <MemoryText text={row.text} />
                  {meta && <span className="hint">{meta}</span>}
                  <Button type="button" aria-label={`Edit ${row.text}`} onClick={() => setEdit({ id: row.id, text: row.text })} size="sm">{t('Edit')}</Button>
                  <Button type="button" aria-label={`Delete ${row.text}`} onClick={() => void del(row.id)} variant="ghost" size="sm">{t('Delete')}</Button>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Summaries({ setting, own, shared, q }: { setting: string; own: SummaryNode[] | null; shared: SummaryNode[] | null; q: string }) {
  if (own === null && shared === null) return null // not available yet: no row
  return (
    <section className="stack gap" aria-label={t('Summaries')} data-setting={setting}>
      <span className="item-title">{t('Summaries')}</span>
      <SummaryList title={t('This Bot')} nodes={own} q={q} />
      <SummaryList title={t('Shared')} nodes={shared} q={q} />
    </section>
  )
}

function SummaryList({ title, nodes, q }: { title: string; nodes: SummaryNode[] | null; q: string }) {
  const shown = nodes && nodes.length > 0 ? filterSummary(summaryTree(nodes), q) : []
  return (
    <div className="stack gap">
      <span className="item-title">{title}</span>
      {nodes === null && <span className="hint">{t('Not available yet')}</span>}
      {nodes && nodes.length === 0 && <span className="hint">{t('Nothing yet.')}</span>}
      {nodes && nodes.length > 0 && shown.length === 0 && <span className="hint">{t('No match')}</span>}
      {shown.length > 0 && <ul className="plain">{shown.map((n) => <Branch key={`${n.lo}-${n.hi}`} node={n} />)}</ul>}
    </div>
  )
}

function Branch({ node }: { node: SummaryBranch }) {
  const label = <><span className="mono">{rangeLabel(node.lo, node.hi)}</span> {node.text}</>
  if (node.children.length === 0) return <li>{label}</li>
  return (
    <li>
      <details>
        <summary>{label}</summary>
        <ul className="plain">{node.children.map((n) => <Branch key={`${n.lo}-${n.hi}`} node={n} />)}</ul>
      </details>
    </li>
  )
}
