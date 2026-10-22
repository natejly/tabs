import { useEffect, useState } from 'react'
import { api, errText, type GenUiItem } from '../../api'
import { Skeleton } from '../../ui'
import { GenUi } from './GenUi'

/** Fetches a stored UI and its saved owner state (again whenever `version` changes) and wires GenUi to the server. */
export function GenUiHost({ id, version, onItem, onError }: { id: string; version?: number; onItem?(item: GenUiItem): void; onError?(e: unknown): void }) {
  const [got, setGot] = useState<{ item: GenUiItem; state: Record<string, unknown> } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    setErr(null)
    Promise.all([api.genui(id), api.genuiState(id).catch(() => ({}))])
      .then(([item, state]) => { if (!dead) { setGot({ item, state }); onItem?.(item) } })
      .catch((e) => { if (!dead) { setErr(errText(e)); onError?.(e) } })
    return () => { dead = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, version])
  if (err) return <p className="hint error-text" role="alert">{err}</p>
  if (!got) return <Skeleton lines={4} />
  const { item, state } = got
  return (
    <GenUi key={`${item.id}:${item.version}`} spec={item.spec} data={item.data} initialState={state} agentId={item.agentId} tainted={!!item.tainted}
      onState={(s) => { void api.saveGenuiState(item.id, s).catch(() => {}) }}
      onSend={(label, st) => api.sendGenui(item.id, label, st)} />
  )
}
