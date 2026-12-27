import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Agent } from '@boathouse/protocol'
import { notifyError, useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { webTarget } from '../../../shared/webUrl'
import { Avatar, Button, Menu, MenuTrigger, Switch, Tip, type MenuEntry } from '../ui'
import { Icon } from './icons'
import { DownloadsButton } from './DownloadsButton'
import { FloatButton } from './FloatingPreview'
import { AddressBar, addressPlaceholder } from './AddressBar'
import { BookmarkStar } from './BookmarkStar'
import { BlockedPerms } from './SiteInfo'
import { useAddressSuggest } from './AddressSuggest'
import { openFromOmnibox } from '../lib/webTab'
import type { OmniOpen } from '../lib/omniSuggest'
import type { SiteTrouble } from '../../../shared/siteInfo'
import { useDesktopUpdate } from '../lib/updates'
import { t } from '../../../shared/i18n'
import './addressbar.css'

const MOD = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'

/**
 * The web tab's one toolbar row (as Chrome's): back, forward and reload, the address and search pill filling the rest, then the agent button.
 * The agent button is the Bot's face and name: its menu asks the Bot about this page, hands this tab to it (the sheet in WebTab, whose move is the physical take-over)
 * the selected Bot only (never the tab's opener). While a Bot drives the tab the slot reads "<Bot> is driving" with Take back instead.
 */
export function WebToolbar({ title, slim, blank, address, zoom, onFind, more, blocked, prompt, trouble, file, botId, tabId, url, loading, nav, focusToken, bots, bot, driver, paused, hist, act, picking, pickFor, onPick, onAsk, onHand, onTakeBack }: {
  /** The page's title (what a new bookmark is named). */
  title?: string
  /** A pinned site's workspace: only back, forward, reload, the address, Find and the ⋯ menu (no Bot chip, point-at or downloads). */
  slim?: boolean
  /** The New tab: the same row with no page behind it (nothing to point at, float or hand over). */
  blank?: boolean
  /** The New tab's own field, in the address bar's place: it searches Tabs as well as the web. */
  address?: ReactNode
  /** The page is zoomed away from the default: a percent chip beside the address, its menu steps or resets. */
  zoom?: { percent: number; by(op: 'in' | 'out' | 'reset'): void }
  onFind?(): void
  /** The page's ⋯ menu (back, find, Chrome, sign-ins...). */
  more: MenuEntry[]
  /** The page tried to open a popup with no click behind it: a "Popup blocked" chip beside the address, answered with Allow once, Always allow this site, or Keep blocking. */
  blocked?: { site: string; count: number; answer(a: boolean | null): void }
  /** An HTML file shown as a page: a read-only "file" chip with its name stands where the address is, and View source swaps the page for the text. */
  file?: { name: string; viewing: boolean; toggle(): void; /** An HTML page's own switch: no internet unless the owner allows it for this page. */ net?: { on: boolean; set(on: boolean): void } }
  /** A pending site-permission request (Allow, Allow this time, Block): drawn under the lock icon. */
  prompt?: ReactNode
  /** Why the site-information icon must not say secure (AddressBar). */
  trouble?: SiteTrouble
  /** The tab's own Bot scope: a file opened from Downloads lands beside this tab. */
  botId: string
  /** The Stage item this toolbar belongs to. */
  tabId: string
  url: string
  loading: boolean
  nav: { back: boolean; fwd: boolean }
  /** Bump to focus and select the address (⌘L, a new blank page). */
  focusToken: number
  bots: Agent[]
  bot?: Agent
  driver?: Agent
  /** The owner is using the tab right now: the mark reads "You're driving". */
  paused?: boolean
  /** The tab's session history (long-press or right-click Back / Forward lists it). */
  hist?: { list(): Promise<{ entries: { title: string; url: string }[]; index: number }>; goTo(index: number): void }
  act: { back(): void; forward(): void; reload(): void; stop(): void; go(url: string): void; hardReload(): void; clearCache(): void; home(): void }
  /** Point-at mode is on. */
  picking?: boolean
  /** The coding session the pick goes to, when the tab sits beside one. */
  pickFor?: string
  onPick(): void
  onAsk(): void
  onHand(): void
  onTakeBack(): void
}) {
  const { settings, patchSettings } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(url)
  useEffect(() => { if (document.activeElement !== input.current) setText(url) }, [url]) // a page that navigates on its own updates the field, never what is being typed
  useEffect(() => { if (focusToken) input.current?.focus() }, [focusToken])
  // Typed text or a chosen row: webTarget says whether it is an address or a search.
  const go = (v: string, open: OmniOpen = 'same') => { const t = webTarget(v, settings.searchEngine); if (t) (open === 'same' || open === 'com' ? act.go(t.url) : openFromOmnibox(botId, t.url, open, tabId)) }
  const sug = useAddressSuggest({ enabled: !driver, text, setText, url, tabId, ...(settings.searchEngine ? { engine: settings.searchEngine } : {}), suggest: settings.searchSuggestions === true, input, go })
  // Long-press (or right-click) Back / Forward: the pages behind or ahead, nearest first.
  // Chrome keeps Stop up to 1350 ms after a load ends under the pointer, so a double click does not stop and then reload.
  const [stopHeld, setStopHeld] = useState(false)
  const over = useRef(false), was = useRef(loading)
  useEffect(() => {
    const before = was.current; was.current = loading
    if (loading) { setStopHeld(false); return }
    if (before && over.current) { setStopHeld(true); const t = setTimeout(() => setStopHeld(false), 1350); return () => clearTimeout(t) }
  }, [loading])
  const stopShown = loading || stopHeld
  const upd = useDesktopUpdate()
  const pending = !!upd && (upd.phase === 'available' || upd.phase === 'downloading' || upd.phase === 'ready')
  const [reloadMenu, setReloadMenu] = useState<HTMLElement | null>(null) // right-click Reload
  const [past, setPast] = useState<{ dir: 'back' | 'fwd'; el: HTMLElement; rows: MenuEntry[] } | null>(null)
  const holdT = useRef<ReturnType<typeof setTimeout> | null>(null)
  const held = useRef(false)
  const openPast = (dir: 'back' | 'fwd', el: HTMLElement) => {
    void hist?.list().then(({ entries, index }) => {
      const at = dir === 'back' ? entries.slice(0, index).map((e, i) => ({ e, i })).reverse() : entries.slice(index + 1).map((e, i) => ({ e, i: index + 1 + i }))
      if (at.length) setPast({ dir, el, rows: at.slice(0, 15).map(({ e, i }): MenuEntry => ({ label: e.title || e.url, onSelect: () => hist.goTo(i) })) })
    }).catch(() => {})
  }
  const press = (dir: 'back' | 'fwd') => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { if (e.button !== 0) return; held.current = false; const el = e.currentTarget; holdT.current = setTimeout(() => { held.current = true; openPast(dir, el) }, 500) },
    onPointerUp: () => { if (holdT.current) clearTimeout(holdT.current) },
    onPointerLeave: () => { if (holdT.current) clearTimeout(holdT.current) },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => { e.preventDefault(); openPast(dir, e.currentTarget) },
    onClickCapture: (e: React.MouseEvent) => { if (held.current) { held.current = false; e.stopPropagation() } }, // the release after a long press is not a click
  })
  const items: MenuEntry[] = bot ? [
    { label: `Ask ${bot.name} about this page`, icon: 'chat', disabled: !url, onSelect: onAsk },
    ...(file ? [] : [{ label: `Hand this tab to ${bot.name}`, icon: 'share', disabled: !url, onSelect: onHand } as MenuEntry]),
  ] : []
  // Page-action chips (Chrome's zoom and popup-blocked chips) live inside the address bar's trailing slot; a file page has no bar, so they stand beside it.
  const chipEls = <>
    {zoom && (
      <MenuTrigger label={t('Page zoom')} side="bottom" align="end" items={[
        { label: t('Zoom in'), icon: 'plus', onSelect: () => zoom.by('in') },
        { label: t('Zoom out'), icon: 'minus', onSelect: () => zoom.by('out') },
        { label: t('Reset'), icon: 'x', onSelect: () => zoom.by('reset') },
      ]}>{(p) => <Button {...p} variant="secondary" size="sm" className="wtb-zoom" icon="search" aria-label={`Page zoom ${zoom.percent}%`} tip="Page zoom">{zoom.percent}%</Button>}</MenuTrigger>
    )}
    {blocked && (
      <MenuTrigger label={t('Popup blocked')} side="bottom" align="end" items={[
        { label: t('Allow this popup'), icon: 'check', onSelect: () => blocked.answer(false) },
        { label: `Always allow popups from ${blocked.site}`, icon: 'check', onSelect: () => blocked.answer(true) },
        { label: t('Keep blocking'), icon: 'x', onSelect: () => blocked.answer(null) },
      ]}>{(p) => <Button {...p} variant="secondary" size="sm" className="wtb-popup" icon="warn" aria-label={blocked.count > 1 ? t('Popup blocked ({count}): allow', { count: blocked.count }) : t('Popup blocked: allow')} tip={t('This site tried to open a popup. Allow it?')}>{blocked.count > 1 ? t('Popup blocked ({count}) — Allow', { count: blocked.count }) : t('Popup blocked — Allow')}</Button>}</MenuTrigger>
    )}
  </>
  const moreItems: MenuEntry[] = pending && upd ? [{ label: upd.phase === 'ready' ? 'Restart to update Tabs' : upd.phase === 'downloading' ? 'Downloading update…' : 'Update Tabs', icon: 'routines', disabled: upd.phase === 'downloading', onSelect: () => void (upd.phase === 'ready' ? window.desktop?.updates?.install() : window.desktop?.updates?.download()) }, 'sep', ...more] : more
  return (
    <div className="wtb" role="toolbar" aria-label={t('Browser')}>
      <Button variant="ghost" icon="arrowLeft" className="wtb-back" aria-label={t('Back')} tip="Back" shortcut={`${MOD}[`} disabled={!nav.back} onClick={act.back} {...(hist ? press('back') : {})} />
      <Button variant="ghost" icon="arrowRight" className="wtb-fwd" aria-label={t('Forward')} tip="Forward" shortcut={`${MOD}]`} disabled={!nav.fwd} onClick={act.forward} {...(hist ? press('fwd') : {})} />
      {past && <Menu anchor={{ current: past.el } as RefObject<HTMLElement>} label={past.dir === 'back' ? t('Back history') : t('Forward history')} items={past.rows} onClose={() => setPast(null)} />}
      <Button key={stopShown ? 'stop' : 'reload'} variant="ghost" className="wtb-reload" icon={stopShown ? 'x' : 'routines'} aria-label={stopShown ? t('Stop loading') : t('Reload')} tip={stopShown ? 'Stop loading' : 'Reload'} disabled={!url} onPointerEnter={() => { over.current = true }} onPointerLeave={() => { over.current = false; setStopHeld(false) }} onClick={(e) => (loading ? act.stop() : held.current ? undefined : e.shiftKey ? act.hardReload() : act.reload())} onContextMenu={(e) => { e.preventDefault(); setReloadMenu(e.currentTarget) }} />
      {reloadMenu && <Menu anchor={{ current: reloadMenu } as RefObject<HTMLElement>} label={t('Reload')} items={[{ label: t('Reload'), onSelect: act.reload }, { label: t('Hard reload'), onSelect: act.hardReload }, { label: t('Empty cache and hard reload'), onSelect: () => { act.clearCache(); act.hardReload() } }]} onClose={() => setReloadMenu(null)} />}
      {!slim && settings.showHomeButton === true && <Button variant="ghost" icon="home" className="wtb-home" aria-label={t('Home')} tip={settings.homepage ? 'Home' : 'Home (New tab)'} shortcut={`${MOD}⇧H`} onClick={() => (settings.homepage ? act.go(settings.homepage) : act.home())} />}
      {file
        ? <div className="wtb-file" role="group" aria-label={t('File page')} title={url}><span className="wtb-file-chip"><Icon name="file" size={12} />{t('File')}</span><span className="wtb-file-name truncate">{file.name}</span></div>
        : address ?? <AddressBar value={sug.value} onChange={sug.onChange} onKeyDown={sug.onKeyDown} onFocus={sug.onFocus} onBlur={sug.onBlur} dropdown={sug.dropdown} chip={sug.chip} page={url || undefined} siteInfo {...(trouble ? { trouble } : {})} {...(prompt ? { prompt } : {})} fullUrls={settings.showFullUrls === true} onToggleFull={() => void patchSettings({ showFullUrls: !settings.showFullUrls }).catch(notifyError)} onPasteGo={(t) => { setText(t); go(t) }} inputRef={input} placeholder={addressPlaceholder(settings.searchEngine)} inputProps={sug.inputProps} trailing={<>{chipEls}{url ? <BlockedPerms url={url} /> : null}{!driver && url ? <BookmarkStar url={url} title={title ?? ''} tabId={tabId} /> : null}</>} />}
      {file && chipEls}
      {file?.net && <Tip label={t('Off: the page cannot send or load anything from the internet. On: it can, and it then runs on its own, with no access to the other files beside it.')}><span className="wtb-net"><Switch checked={file.net.on} onChange={file.net.set} label={t('Allow internet for this page')} showLabel /></span></Tip>}
      {file && <Button variant={file.viewing ? 'secondary' : 'ghost'} icon="code" className="wtb-source" aria-pressed={file.viewing} onClick={file.toggle}>{file.viewing ? t('View page') : t('View source')}</Button>}
      {!slim && !blank && <Button variant={picking ? 'secondary' : 'ghost'} icon="pick" className="wtb-pick" aria-label={pickFor ? `Point at an element for ${pickFor}` : t('Point at an element')} aria-pressed={!!picking} tip={picking ? 'Stop pointing (Esc)' : pickFor ? `Point at an element for ${pickFor}` : 'Point at an element'} disabled={!url || !!file?.viewing} onClick={onPick} />}
      {!slim && !blank && <FloatButton id={tabId} />}
      {!slim && <DownloadsButton botId={botId} />}
      {slim && <Button variant="ghost" icon="search" aria-label={t('Find in page')} tip="Find in page" disabled={!url} onClick={onFind} />}
      <MenuTrigger label={t('More')} items={moreItems} side="bottom" align="end">{(p) => pending ? <Button {...p} variant="ghost" icon="moreV" className="wtb-more-update" aria-label={t('More (an update is available)')} tip="More: an update is available">{t('Update')}</Button> : <Button {...p} variant="ghost" icon="moreV" aria-label={t('More')} tip="More" />}</MenuTrigger>
      {!slim && (driver
        ? <div className="wtb-drive bot-scope" style={botStyleOf(driver)} role="status" aria-label={paused ? `You are driving, ${driver.name} is paused` : `${driver.name} is driving`}>
            <Avatar agent={driver} size={20} /><span className="wtb-drive-t truncate" title={paused ? `You're driving. ${driver.name} is paused.` : undefined}>{paused ? `You're driving. ${driver.name} is paused.` : `${driver.name} is driving`}</span>
            <Button size="sm" onClick={onTakeBack}>{t('Take back')}</Button>
          </div>
        : bot && <MenuTrigger label={`${bot.name}: hand off or ask about this page`} items={items} side="bottom" align="end">{(p) => (
            <Button {...p} variant="ghost" className="wtb-agent bot-scope" style={botStyleOf(bot)} aria-label={`${bot.name}: hand off or ask about this page`} tip={`${bot.name}: hand off or ask about this page`}><Avatar agent={bot} size={20} /><span className="wtb-agent-t truncate">{bot.name}</span></Button>
          )}</MenuTrigger>)}
    </div>
  )
}
