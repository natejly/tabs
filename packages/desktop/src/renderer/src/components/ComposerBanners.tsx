import { useMemo, useState } from 'react'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { useChatPrefs } from '../lib/chatPrefs'
import { bannerView, dismissBanner, type BannerItem } from '../lib/composerBanners'
import { usePendingSends } from '../lib/pendingSends'
import { Banner } from '../ui'
import { useProviders } from './ModelSelect'
import { t } from '../../../shared/i18n'

/**
 * Notices above the composer, stacked by urgency: the most urgent shows, "N more" opens the rest, each one can be dismissed.
 * Passing status (a fallback model, a retry) stays a toast and "Stopped" stays HaltedBanner; this stack holds the conditions that last until fixed.
 */
export function ComposerBannerStack({ agentId }: { agentId: string }) {
  const { offline } = useApp()
  const { prefs } = useChatPrefs(agentId)
  const { list } = useProviders()
  const waiting = usePendingSends().filter((p) => p.agentId === agentId && !p.failed).length
  const [open, setOpen] = useState(false)
  const [, bump] = useState(0)
  const items = useMemo<BannerItem[]>(() => {
    const out: BannerItem[] = []
    if (list && list.length === 0) out.push({ id: 'no-provider', kind: 'warn', priority: 1, text: 'No model provider is connected, so this Bot cannot reply yet.', action: { label: t('Connect'), run: () => emit('navigate', 'settings:models') } })
    else if (prefs?.usable === false) out.push({ id: 'model-gone', kind: 'warn', priority: 2, text: "This chat's model is no longer connected; replies use the Bot's own model.", action: { label: t('Models'), run: () => emit('navigate', 'settings:models') } })
    if (offline && waiting > 0) out.push({ id: 'held', kind: 'info', priority: 3, text: `${waiting} message${waiting === 1 ? '' : 's'} waiting for the connection. ${waiting === 1 ? 'It sends' : 'They send'} when Tabs reconnects.` })
    return out
  }, [list, prefs?.usable, offline, waiting])
  const { shown, more } = bannerView(agentId, items, open)
  if (!shown.length) return null
  return (
    <div className="composer-banners" data-testid="composer-banners">
      {shown.map((b) => (
        <Banner key={b.id} kind={b.kind} {...(b.action ? { onRetry: b.action.run, retryLabel: b.action.label } : {})} onDismiss={() => { dismissBanner(agentId, b.id); bump((n) => n + 1) }}>{b.text}</Banner>
      ))}
      {more > 0 && <button type="button" className="btn sm ghost" onClick={() => setOpen(true)}>{t('{more} more', { more })}</button>}
      {open && shown.length > 1 && <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>{t('Show less')}</button>}
    </div>
  )
}
