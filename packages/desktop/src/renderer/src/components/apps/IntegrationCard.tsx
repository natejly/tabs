import { useAppOptional } from '../../context'
import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import type { ReactNode } from 'react'
import { Card } from './AppCard'
import { actionOf, pillOf, reachWords, type CardAction, type CardState } from '../../lib/integrations'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'
import { AppIcon } from './AppIcon'

/**
 * One catalog service on Settings > Connections. The card body opens the card; the one action button is a sibling in the card's footer (Card never nests it). The Unverified badge is the
 * catalog's own word until the owner's manual check; it never changes what the card can do. Nothing here shows a token, a secret or a stored server address.
 */
export function IntegrationCard({ item, row, state, busy, tag, extra, onOpen, onAction }: { item: IntegrationItem; row?: AppRow; state: CardState; busy?: boolean; /** "Suggested", with `extra` holding its Hide button. */ tag?: string; extra?: ReactNode; onOpen(): void; onAction(a: CardAction): void }) {
  const devMode = useAppOptional()?.devMode === true
  const pill = pillOf(state, item)
  const act = actionOf(state)
  const note = state === 'unreachable'
    ? t('Last try: {why}.', { why: reachWords(row?.reachClass) })
    : state === 'unavailable' ? (item.blocker ?? t('Not available yet.')) : ''
  const footer = act || note || extra
    ? <span className="row gap wrap">
        {act && <Button type="button" variant={state === 'available' || state === 'vendor-app' ? 'primary' : 'secondary'} size="sm" disabled={busy || state === 'connecting'} loading={busy} data-testid={`integration-${act.action}-${item.id}`} onClick={() => onAction(act.action)}>{act.label}</Button>}
        {extra}
        {note && <span className="hint" role="status">{note}</span>}
      </span>
    : undefined
  return (
    <Card icon={<AppIcon icon={item.icon} name={item.name} homepage={item.homepage} />} title={item.name} desc={item.description}
      pill={pill.label} tone={pill.tone} tag={tag} badge={devMode && item.status === 'unverified' ? t('Unverified') : null}
      sub={state === 'connected' || state === 'needs-signin' ? row?.account?.label : undefined} onClick={onOpen} footer={footer} />
  )
}
