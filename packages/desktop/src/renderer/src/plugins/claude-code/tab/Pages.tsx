import type { CodePage } from '@boathouse/protocol'
import { botWebKeyOfTab, useBotWeb } from '../../../lib/botWeb'
import { itemId, stageDispatch } from '../../../lib/stage'
import { Button, MenuTrigger, type MenuEntry } from '../../../ui'
import { visible } from './clean'
import { t } from '../../../../../shared/i18n'

/** "1 page" / "N pages": the browser pages this live session opened. Picking one fronts its tab in the Stage (what the live page card's Open does); Take over and Done live on that tab. Titles and addresses are page data: plain text in the menu, truncated, never links. */
export function Pages({ pages, agentId }: { pages: CodePage[]; agentId: string }) {
  useBotWeb() // a page whose tab is not mounted yet becomes pickable when it is
  if (!pages.length) return null
  const items: MenuEntry[] = pages.map((p) => {
    const key = botWebKeyOfTab(agentId, p.id)
    const host = p.url.replace(/^https?:\/\//, '')
    return { label: `${p.kind === 'preview' ? 'Preview' : 'Page'} · ${visible(p.title.trim() || host || 'Blank page').slice(0, 60)}`, desc: host.slice(0, 60) || undefined, disabled: !key, onSelect: () => { if (key) stageDispatch({ t: 'focus', id: itemId('botweb', key) }) } }
  })
  return (
    <MenuTrigger label={t('Pages this session opened')} align="start" items={items}>
      {(p) => <Button {...p} variant="ghost" size="sm" className="wg-chip ct-pages" data-testid="ct-pages">{pages.length} {pages.length === 1 ? 'page' : 'pages'}</Button>}
    </MenuTrigger>
  )
}
