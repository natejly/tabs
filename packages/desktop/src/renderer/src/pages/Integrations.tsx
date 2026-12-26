import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { AddMcpDialog } from '../components/apps/AddMcpDialog'
import { ConnectIntegrationDialog } from '../components/apps/ConnectIntegrationDialog'
import { IntegrationCard } from '../components/apps/IntegrationCard'
import { IntegrationStub } from '../components/apps/IntegrationStub'
import { cardState, connectable, groupItems, rowOf, signInAgain, type CardAction } from '../lib/integrations'
import { useAppsFilter } from '../lib/appsFilter'
import { AppIcon } from '../components/apps/AppIcon'
import { Card } from '../components/apps/AppCard'
import { useApp } from '../context'
import { builtInIntegrations } from '../plugins/registry'
import { openAppNext } from '../lib/tour'
import { emit, on } from '../lib/bus'
import { takeIntegration } from '../lib/tour'
import { Banner, Button, EmptyState, SkeletonList } from '../ui'
import { t } from '../../../shared/i18n'

/** Settings > Integrations: the catalog of services a Bot can connect to, one card each, with a one-click Connect. Hand-added MCP servers stay on Connections > Apps. */
export function IntegrationsPage() {
  const { navigate } = useApp()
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
  const builtins = builtInIntegrations.flatMap(({ id, title }) => {
    const row = rows.find((r) => r.id === id)
    return row && `${title} ${row.name} ${row.description}`.toLowerCase().includes(q.trim().toLowerCase()) ? [{ row, title }] : []
  })
  const connecting = item(typeof dialog === 'string' && dialog !== 'custom' ? dialog : null)
  return (
    <div className="page">
      {err && <Banner kind="error" onRetry={load} onDismiss={() => setErr(null)}>{err}</Banner>}
      {unknown && <Banner kind="info" onDismiss={() => setUnknown(null)}>{t('That service is not in the list.')}</Banner>}
      {items === null ? <SkeletonList rows={4} /> : (
        <div className="stack apps-groups" data-setting="integrations.list">
          <p className="hint">{t('Services your Bots can use. Connect one and review its tools. Every Bot can then use it, unless you turn it off for that Bot.')}</p>
          {builtins.length > 0 && <section className="sec" aria-label={t('Built in')}>
            <h2 className="sec-title">{t('Built in')}</h2>
            <div className="app-grid">{builtins.map(({ row, title }) => (
              <Card key={row.id} icon={<AppIcon icon={row.icon} name={row.name} homepage={row.homepage} />} title={title} desc={row.description}
                pill={row.name} tone="" onClick={() => { openAppNext(row.id); emit('apps:open'); navigate('apps') }} />
            ))}</div>
          </section>}
          {groups.map((g) => (
            <section key={g.category} className="sec" aria-label={g.title}>
              <h2 className="sec-title">{g.title}</h2>
              <div className="app-grid">
                {g.items.map((i) => <IntegrationCard key={i.id} item={i} row={rowOf(i, rows)} state={stateOf(i)} busy={busy === i.id} onOpen={() => setOpen(i.id)} onAction={(a) => void act(i, a)} />)}
              </div>
            </section>
          ))}
          {q && !builtins.length && groups.length === 0 && <EmptyState title={t('No matches')} />}
          <section className="sec" aria-label={t('Custom')}>
            <div className="app-grid">
              <div className="row gap wrap" data-setting="integrations.add-server">
                <Button type="button" icon="plus" onClick={() => setDialog('custom')}>{t('Add a custom server')}</Button>
                <span className="hint">{t('For developers: connect an MCP server.')}</span>
              </div>
            </div>
          </section>
        </div>
      )}
      {connecting && <ConnectIntegrationDialog item={connecting} onClose={() => { setDialog(null); load() }} onChanged={load} />}
      {dialog === 'custom' && <AddMcpDialog onClose={() => setDialog(null)} onAdded={() => { setDialog(null); load() }} />}
    </div>
  )
}
