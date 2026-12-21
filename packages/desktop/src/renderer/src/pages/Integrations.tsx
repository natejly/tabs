import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { AddMcpDialog } from '../components/apps/AddMcpDialog'
import { ConnectIntegrationDialog } from '../components/apps/ConnectIntegrationDialog'
import { IntegrationCard } from '../components/apps/IntegrationCard'
import { IntegrationStub } from '../components/apps/IntegrationStub'
import { Icon } from '../components/icons'
import { cardState, connectable, groupItems, rowOf, signInAgain, type CardAction } from '../lib/integrations'
import { useAppsFilter } from '../lib/appsFilter'
import { on } from '../lib/bus'
import { takeIntegration } from '../lib/tour'
import { Banner, EmptyState, SkeletonList } from '../ui'
import { t } from '../../../shared/i18n'

/** Settings > Integrations: the catalog of services a Bot can connect to, one card each, with a one-click Connect. Hand-added MCP servers stay on Connections > Apps. */
export function IntegrationsPage() {
  const q = useAppsFilter() // the Settings search box above narrows the cards
  const [items, setItems] = useState<IntegrationItem[] | null>(null)
  const [rows, setRows] = useState<AppRow[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [dialog, setDialog] = useState<string | 'custom' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [unknown, setUnknown] = useState<string | null>(null)

  const load = useCallback(() => {
    api.integrations().then((r) => { setItems(r.items); setErr(null) }).catch((e) => { setErr(errText(e)); setItems((c) => c ?? []) })
    api.managePlugins().then(setRows).catch(() => {}) // without rows a card still shows from the catalog alone
  }, [])
  useEffect(load, [load])

  // A deep link (`settings:integrations/<id>`, a chat's Connect card, the lapse notice): open that card; a connectable one that is not connected starts its Connect dialog.
  const arrive = useCallback((list: IntegrationItem[], id: string) => {
    const item = list.find((i) => i.id === id)
    if (!item) { setUnknown(id); return }
    setUnknown(null)
    if (connectable(item) && item.state === 'available') setDialog(item.id)
    else setOpen(item.id)
  }, [])
  const [pending, setPending] = useState<string | null>(() => takeIntegration())
  useEffect(() => on('integrations:open', () => { const id = takeIntegration(); if (id) setPending(id) }), [])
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
    } catch (e) { setErr(errText(e)) } finally { setBusy(null); load() }
  }

  const opened = item(open)
  if (opened) return <IntegrationStub item={opened} row={rowOf(opened, rows)} state={stateOf(opened)} busy={busy === opened.id} onBack={() => { setOpen(null); load() }} onAction={(a) => void act(opened, a)} onChanged={load} />

  const groups = groupItems(items ?? [], q)
  const connecting = item(typeof dialog === 'string' && dialog !== 'custom' ? dialog : null)
  return (
    <div className="page">
      {err && <Banner kind="error" onRetry={load} onDismiss={() => setErr(null)}>{err}</Banner>}
      {unknown && <Banner kind="info" onDismiss={() => setUnknown(null)}>{t('That service is not in the list.')}</Banner>}
      {items === null ? <SkeletonList rows={4} /> : (
        <div className="stack apps-groups" data-setting="integrations.list">
          <p className="hint">{t('Services your Bots can use. Connect one, review its tools, then turn it on for a Bot.')}</p>
          {groups.map((g) => (
            <section key={g.category} className="sec" aria-label={g.title}>
              <h2 className="sec-title">{g.title}</h2>
              <div className="app-grid">
                {g.items.map((i) => <IntegrationCard key={i.id} item={i} row={rowOf(i, rows)} state={stateOf(i)} busy={busy === i.id} onOpen={() => setOpen(i.id)} onAction={(a) => void act(i, a)} />)}
              </div>
            </section>
          ))}
          {q && groups.length === 0 && <EmptyState title={t('No matches')} />}
          <section className="sec" aria-label={t('Custom')}>
            <div className="app-grid">
              <button type="button" className="app-card app-add" data-setting="integrations.add-server" onClick={() => setDialog('custom')}><Icon name="plus" size={16} /> <span className="stack"><span>{t('Add a custom server')}</span><span className="hint">{t('For developers: connect an MCP server.')}</span></span></button>
            </div>
          </section>
        </div>
      )}
      {connecting && <ConnectIntegrationDialog item={connecting} onClose={() => { setDialog(null); load() }} onChanged={load} />}
      {dialog === 'custom' && <AddMcpDialog onClose={() => setDialog(null)} onAdded={() => { setDialog(null); load() }} />}
    </div>
  )
}
