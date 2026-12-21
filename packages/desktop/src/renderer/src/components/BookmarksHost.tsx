import { useEffect, useRef } from 'react'
import { notifyError } from '../context'
import { useApp } from '../context'
import { bookmarkAll, useBookmarks } from '../lib/bookmarks'
import { emit, on } from '../lib/bus'
import { pagesOf } from '../lib/openBox'
import { useStage } from '../lib/stage'
import { openFromOmnibox, webUrlOf } from '../lib/webTab'
import { BookmarkManager } from './BookmarkManager'
import { localeTag } from '../../../shared/i18n'
import { dayText } from '../lib/timeFormat'

/**
 * What the Bookmarks menu, ⌘D, ⌘⇧D, ⌘⇧B and ⌘⌥B ask for, on the bus ('bookmarks'): star the front page, bookmark every open page into a new folder, show or hide the bar,
 * open the manager, open one bookmark as a tab. Mounted once in the Stage; `botId` owns the tabs it opens.
 */
export function BookmarksHost({ botId }: { botId?: string }) {
  const st = useStage()
  const { settings, patchSettings, toast } = useApp()
  const { items } = useBookmarks() // loads the list (and the one-time Chrome copy)
  const barOn = settings.showBookmarksBar === true
  useEffect(() => { window.desktop?.bookmarksMenu?.(items, barOn) }, [items, barOn]) // keeps the menu bar's Bookmarks menu current
  const S = useRef({ st, bar: settings.showBookmarksBar === true, botId }); S.current = { st, bar: settings.showBookmarksBar === true, botId }
  useEffect(() => on('bookmarks', (d) => {
    const e = d as { act: string; url?: string }
    const s = S.current
    if (e.act === 'star-front') { const front = pagesOf(s.st.items, webUrlOf).find((p) => p.kind === 'web' && p.tabId === s.st.current); if (front) emit('bookmarks', { act: 'star', tabId: front.tabId }) }
    else if (e.act === 'all') {
      const pages = pagesOf(s.st.items, webUrlOf).filter((p) => p.kind === 'web').map((p) => ({ title: p.title, url: p.url }))
      void bookmarkAll(pages, `Bookmarks ${dayText(Date.now())}`).then(() => { if (pages.length) toast(`Bookmarked ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`) }).catch(notifyError)
    } else if (e.act === 'bar') void patchSettings({ showBookmarksBar: !s.bar }).catch(notifyError)
    else if (e.act === 'open' && e.url && s.botId) openFromOmnibox(s.botId, e.url, 'tab')
  }), [toast, patchSettings])
  return <BookmarkManager open={(url) => { if (botId) openFromOmnibox(botId, url, 'tab') }} />
}
