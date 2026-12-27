import { useEffect, useState } from 'react'
import { api, errText, type GenUiItem } from '../../api'
import { Skeleton } from '../../ui'
import { GenUi } from './GenUi'

/** Fetches a stored UI and its saved owner state (again whenever `version` changes) and wires GenUi to the server. */
export function GenUiHost({ id, version, onItem, onError }: { id: string; version?: number; onItem?(item: GenUiItem): void; onError?(e: unknown): void }) {
  const [got, setGot] = useState<{ item: GenUiItem; state: Record<string, unknown>; answered?: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    setErr(null)
    Promise.all([api.genui(id), api.genuiState(id).catch(() => ({ state: {}, answered: undefined }))])
      .then(([item, s]) => { if (!dead) { setGot({ item, state: s.state, answered: s.answered }); onItem?.(item) } })
      .catch((e) => { if (!dead) { setErr(errText(e)); onError?.(e) } })
    return () => { dead = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, version])
  if (err) return <p className="hint error-text" role="alert">{err}</p>
  if (!got) return <Skeleton lines={4} />
  const { item, state, answered } = got
  const mark = (label: string) => setGot((g) => g && { ...g, answered: label })
  return (
    <GenUi key={`${item.id}:${item.version}`} spec={item.spec} data={item.data} initialState={state} agentId={item.agentId} tainted={!!item.tainted}
      onState={(s) => { void api.saveGenuiState(item.id, s).catch(() => {}) }}
      answered={answered}
      onSend={async (label, st) => {
        try { await api.sendGenui(item.id, label, st) } catch (e) { if ((e as { status?: number }).status !== 409 || errText(e) !== 'Already answered') throw e }
        mark(label)
      }} />
  )
}
