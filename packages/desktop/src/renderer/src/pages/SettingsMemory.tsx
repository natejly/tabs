import type { MemoryLine } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { ErrorBanner, Sec } from './common'
import { Field } from '../ui'

/** What each Bot remembers, and the notes shared by every Bot. */
export function MemoryPage() {
  const { agents } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [id, setId] = useState('')
  const botId = id || bots[0]?.id || ''
  const [own, setOwn] = useState<MemoryLine[] | null>(null)
  const [shared, setShared] = useState<MemoryLine[]>([])
  const [err, setErr] = useState<unknown>(null)
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null)
  const load = useCallback(() => {
    if (!botId) return
    Promise.all([api.memories(botId), api.memories(undefined, 'owner')]).then(([o, s]) => { setOwn(o); setShared(s); setErr(null) }).catch(setErr)
  }, [botId])
  useEffect(() => { setOwn(null); setEdit(null); load() }, [load])
  const save = async () => {
    if (!edit?.text.trim()) return
    try { await api.updateMemory(edit.id, edit.text.trim()); setEdit(null); load() } catch (e) { setErr(e) }
  }
  const del = async (rowId: string) => {
    if (!confirm('Delete this memory?')) return
    try { await api.deleteMemory(rowId); load() } catch (e) { setErr(e) }
  }
  return (
    <Sec title="Memory">
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {bots.length === 0 ? <p className="hint">No Bots.</p> : (
        <Field label="Bot">{(fid) => (
          <select id={fid} value={botId} onChange={(e) => setId(e.target.value)}>
            {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}</Field>
      )}
      <MemoryList title="This Bot" rows={own} edit={edit} setEdit={setEdit} save={save} del={del} />
      <MemoryList title="Shared" rows={shared} edit={edit} setEdit={setEdit} save={save} del={del} />
    </Sec>
  )
}

function MemoryList({ title, rows, edit, setEdit, save, del }: {
  title: string
  rows: MemoryLine[] | null
  edit: { id: string; text: string } | null
  setEdit(v: { id: string; text: string } | null): void
  save(): Promise<void>
  del(id: string): Promise<void>
}) {
  return (
    <div className="stack gap">
      <span className="item-title">{title}</span>
      {rows && rows.length === 0 && <span className="hint">Nothing yet.</span>}
      <ul className="plain">
        {(rows ?? []).map((row) => (
          <li key={row.id} className="row gap">
            {edit?.id === row.id ? (
              <>
                <input className="input grow" aria-label="Memory" value={edit.text} onChange={(e) => setEdit({ id: row.id, text: e.target.value })} />
                <button type="button" className="btn sm" onClick={() => void save()}>Save</button>
                <button type="button" className="btn sm ghost" onClick={() => setEdit(null)}>Cancel</button>
              </>
            ) : (
              <>
                <span className="grow">{row.text}</span>
                <button type="button" className="btn sm" aria-label={`Edit ${row.text}`} onClick={() => setEdit({ id: row.id, text: row.text })}>Edit</button>
                <button type="button" className="btn sm ghost" aria-label={`Delete ${row.text}`} onClick={() => void del(row.id)}>Delete</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
