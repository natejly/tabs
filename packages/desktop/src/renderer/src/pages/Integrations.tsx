import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import { ConnectIntegrationDialog } from '../components/apps/ConnectIntegrationDialog'
import { IntegrationCard } from '../components/apps/IntegrationCard'
import { IntegrationStub } from '../components/apps/IntegrationStub'
import { cardState, connectable, rowOf, signInAgain, type CardAction } from '../lib/integrations'
import { on } from '../lib/bus'
import { takeIntegration } from '../lib/tour'

/**
 * The catalog services shown on Settings > Connections: their list, one-click Connect, the opened card and the deep links into it.
 * `active` is false where the Apps page is reused without services (Dev mode, built-in features).
 */
export function useCatalog(rows: AppRow[], { active, reload, onArrive }: { active: boolean; reload(): void; onArrive(): void }) {
  const [items, setItems] = useState<IntegrationItem[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [dialog, setDialog] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [unknown, setUnknown] = useState(false)

  const load = useCallback(() => {
    if (!active) return
    api.integrations().then((r) => { setItems(r.items); setErr(null) }).catch((e) => { setErr(errText(e)); setItems((c) => c ?? []) })
  }, [active])
  useEffect(load, [load])
  const refresh = () => { load(); reload() }

  // A deep link (`settings:integrations/<id>`, a chat's Connect card, the lapse notice): open that card; a connectable one that is not connected starts its Connect dialog.
  const arrive = useCallback((list: IntegrationItem[], id: string) => {
    const item = list.find((i) => i.id === id)
    if (!item) { setUnknown(true); return }
    setUnknown(false); onArrive()
    if (connectable(item) && item.state === 'available') { setOpen(null); setDialog(item.id) }
    else setOpen(item.id)
  }, [onArrive])
  const [pending, setPending] = useState<string | null>(() => (active ? takeIntegration() : null))
  useEffect(() => (active ? on('integrations:open', () => { const id = takeIntegration(); if (id) setPending(id) }) : undefined), [active])
  useEffect(() => { if (pending && items) { arrive(items, pending); setPending(null) } }, [pending, items, arrive])

  const item = (id: string | null) => items?.find((i) => i.id === id)
  const stateOf = (i: IntegrationItem) => cardState(i, rowOf(i, rows), busy === i.id)
  const act = async (i: IntegrationItem, a: CardAction) => {
    if (a === 'connect' || a === 'setup') return setDialog(i.id)
    if (a === 'review') return setOpen(i.id)
    setBusy(i.id); setErr(null)
    try {
      if (a === 'retry') await api.integrationRetry(i.id)
      else await signInAgain({ connectApp: (id, body) => api.connectApp(id, body) as unknown as Promise<Record<string, unknown>>, oauthListen: (p) => window.desktop.oauthListen(p), oauthResult: (u) => window.desktop.oauthResult(u) }, i)
    } catch (e) { setErr(errText(e)) } finally { setBusy(null); refresh() }
  }

  const card = (i: IntegrationItem, extra?: { tag?: string; footer?: ReactNode }) => (
    <IntegrationCard key={i.id} item={i} row={rowOf(i, rows)} state={stateOf(i)} busy={busy === i.id} tag={extra?.tag} extra={extra?.footer} onOpen={() => setOpen(i.id)} onAction={(a) => void act(i, a)} />
  )
  const opened = item(open)
  const connecting = item(dialog)
  return {
    items, err, unknown,
    clearErr: () => setErr(null), clearUnknown: () => setUnknown(false), close: () => setOpen(null), load, card,
    detail: opened ? <IntegrationStub item={opened} row={rowOf(opened, rows)} state={stateOf(opened)} busy={busy === opened.id} onBack={() => { setOpen(null); refresh() }} onAction={(a) => void act(opened, a)} onChanged={refresh} /> : null,
    dialog: connecting ? <ConnectIntegrationDialog item={connecting} onClose={() => { setDialog(null); refresh() }} onChanged={refresh} /> : null,
  }
}
