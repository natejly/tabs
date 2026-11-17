import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { asViewLine, filterSummary, lineMatches, memoriesFromBody, memoryMeta, rangeLabel, summaryTree, treeFromBody, visibleConflicts, type MemoryViewLine, type SummaryBranch, type SummaryNode } from '../../lib/memoryView'
import { ErrorBanner, Sec } from '../../pages/common'
import { rowShown } from '../../pages/settingRow'
import { LocalFallbackHint, SearchModelStatus } from '../../components/LocalFallbacks'
import { askConfirm, Field } from '../../ui'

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
    Promise.all([api.memoryBody(botId), api.memoryBody(undefined, 'owner')]).then(([o, s]) => {
      setOwn(memoriesFromBody(o).map(asViewLine)); setShared(memoriesFromBody(s).map(asViewLine))
      setOwnTree(treeFromBody(o)); setSharedTree(treeFromBody(s))
      setErr(null)
    }).catch(setErr)
  }, [botId])
  useEffect(() => { setOwn(null); setOwnTree(undefined); setSharedTree(undefined); setEdit(null); load() }, [load])
  const save = async () => {
    if (!edit?.text.trim()) return
    try { await api.updateMemory(edit.id, edit.text.trim()); setEdit(null); load() } catch (e) { setErr(e) }
  }
  const del = async (rowId: string) => {
    if (!await askConfirm({ title: 'Delete memory?', body: 'Delete this memory?', confirmLabel: 'Delete', danger: true })) return
    try { await api.deleteMemory(rowId); load() } catch (e) { setErr(e) }
  }
  const rows = [...(own ?? []), ...shared]
  const corr = show === 'corrections'
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {(
        <>
          <Field setting="memory.corrections" label="Show">{(fid) => (
            <>
              <select id={fid} value={show} onChange={(e) => setShow(e.target.value as 'all' | 'corrections')}>
                <option value="all">All memories</option>
                <option value="corrections">Corrections only</option>
              </select>
              {show === 'corrections' && <span className="hint">What this Bot picked up from you in chat. It applies them next time.</span>}
            </>
          )}</Field>
          <input data-setting="memory.search" className="input" type="search" placeholder="Search memories" aria-label="Search memories" value={q} onChange={(e) => setQ(e.target.value)} />
          <MemoryList setting="memory.this-bot" title={corr ? 'Corrections' : 'This Bot'} rows={corr && own ? own.filter((r) => r.text.startsWith(CORRECTION)) : own} q={q} edit={edit} setEdit={setEdit} save={save} del={del} />
          {!corr && <MemoryList setting="memory.shared" title="Shared with every Bot" rows={shared} q={q} edit={edit} setEdit={setEdit} save={save} del={del} />}
          {!corr && own && <Conflicts setting="memory.conflicts" rows={rows} q={q} />}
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
    Promise.all([api.memoryBody(botId), api.memoryBody(undefined, 'owner')]).then(([o, s]) => { setOwn(treeFromBody(o)); setShared(treeFromBody(s)) }).catch(() => {})
  }, [botId])
  return (
    <Sec title="Memory">
      {own !== undefined && shared !== undefined && <Summaries setting="memory.summaries" own={own} shared={shared} q="" />}
      <SearchModelStatus setting="memory.search-model" />
    </Sec>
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
      {rows && rows.length === 0 && <span className="hint">Nothing yet.</span>}
      {rows && rows.length > 0 && shown.length === 0 && <span className="hint">No match</span>}
      <ul className="plain">
        {shown.map((row) => {
          const meta = memoryMeta(row)
          return (
            <li key={row.id} id={`memory-${row.id}`} className="row gap">
              {edit?.id === row.id ? (
                <>
                  <input className="input grow" aria-label="Memory" value={edit.text} onChange={(e) => setEdit({ id: row.id, text: e.target.value })} />
                  <button type="button" className="btn sm" onClick={() => void save()}>Save</button>
                  <button type="button" className="btn sm ghost" onClick={() => setEdit(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <span className="grow">{row.text}</span>
                  {meta && <span className="hint">{meta}</span>}
                  <button type="button" className="btn sm" aria-label={`Edit ${row.text}`} onClick={() => setEdit({ id: row.id, text: row.text })}>Edit</button>
                  <button type="button" className="btn sm ghost" aria-label={`Delete ${row.text}`} onClick={() => void del(row.id)}>Delete</button>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Both sides of each conflict (edit or delete either memory in the lists above). */
function Conflicts({ setting, rows, q }: { setting: string; rows: MemoryViewLine[]; q: string }) {
  const all = visibleConflicts(rows, '')
  const shown = visibleConflicts(rows, q)
  return (
    <section className="stack gap" aria-label="Conflicts" data-setting={setting}>
      <span className="item-title">Conflicts</span>
      {all.length === 0 && <span className="hint">Nothing yet.</span>}
      {all.length > 0 && shown.length === 0 && <span className="hint">No match</span>}
      <ul className="plain">
        {shown.map((c) => (
          <li key={`${c.kind}:${c.line.id}:${c.otherId}`} className="stack">
            <span className="hint">{c.kind === 'superseded' ? 'Superseded' : 'Contradiction'}</span>
            <span>{c.line.text}</span>
            <span>{c.other?.text ?? c.otherId}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Summaries({ setting, own, shared, q }: { setting: string; own: SummaryNode[] | null; shared: SummaryNode[] | null; q: string }) {
  if (own === null && shared === null) return null // not available yet: no row
  return (
    <section className="stack gap" aria-label="Summaries" data-setting={setting}>
      <span className="item-title">Summaries</span>
      <SummaryList title="This Bot" nodes={own} q={q} />
      <SummaryList title="Shared" nodes={shared} q={q} />
    </section>
  )
}

function SummaryList({ title, nodes, q }: { title: string; nodes: SummaryNode[] | null; q: string }) {
  const shown = nodes && nodes.length > 0 ? filterSummary(summaryTree(nodes), q) : []
  return (
    <div className="stack gap">
      <span className="item-title">{title}</span>
      {nodes === null && <span className="hint">Not available yet</span>}
      {nodes && nodes.length === 0 && <span className="hint">Nothing yet.</span>}
      {nodes && nodes.length > 0 && shown.length === 0 && <span className="hint">No match</span>}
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
