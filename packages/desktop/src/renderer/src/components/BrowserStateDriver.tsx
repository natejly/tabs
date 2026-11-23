import { useEffect, useRef } from 'react'
import { useApp } from '../context'
import { botWebKeyOfTab, useBotWeb } from '../lib/botWeb'
import { feedStateOf, useBrowserFeed } from '../lib/browserFeed'
import { browserStatesNow, busy, clearDone, clearUnread, ended, forgetTab, markChanged, markDone, markFinished, staleTabs } from '../lib/browserStates'
import { itemId, useStage } from '../lib/stage'

/** Watches the Bots' runs and pages and feeds the tab states (Done, Unread). `front`: the tab the owner is looking at, or null. Renders nothing. */
export function BrowserStateDriver({ front }: { front: string | null }) {
  const { agents } = useApp()
  const { pages } = useBotWeb()
  const st = useStage()
  const F = useRef(front); F.current = front
  const status = useRef<Record<string, string>>({})
  const seen = useRef<Record<string, string>>({})
  // A run ended on the tab the Bot last acted on: Done there. A new run clears it.
  useEffect(() => {
    for (const a of agents) {
      const prev = status.current[a.id]
      status.current[a.id] = a.status
      const pageIds = st.items.filter((i) => i.kind === 'botweb' && i.botId === a.id).map((i) => i.id)
      if (busy(a.status) && !busy(prev)) for (const id of pageIds) clearDone(id)
      if (ended(prev, a.status)) {
        const k = botWebKeyOfTab(a.id, feedStateOf(a.id)?.tabId)
        const id = k ? itemId('botweb', k) : pageIds.length === 1 ? pageIds[0] : undefined // the Bot's only page, when the feed has not said which
        if (id && pageIds.includes(id)) markFinished(id, F.current)
        for (const p of pageIds) if (p !== id) markDone(p) // every page of the run reads the same as the run: Done, never Idle on one card and Done on the next
      }
    }
  }, [agents]) // eslint-disable-line react-hooks/exhaustive-deps
  // A Bot page changed (address or title) while another tab was in front.
  useEffect(() => {
    for (const [k, p] of Object.entries(pages)) {
      const sig = `${p.url}|${p.title}`
      if (seen.current[k] !== undefined && seen.current[k] !== sig) markChanged(itemId('botweb', k), F.current)
      seen.current[k] = sig
    }
  }, [pages])
  useEffect(() => { if (front) clearUnread(front) }, [front])
  useEffect(() => { // a closed tab leaves nothing behind
    const open = new Set(st.items.map((i) => i.id))
    for (const k of Object.keys(seen.current)) if (!open.has(itemId('botweb', k))) { forgetTab(itemId('botweb', k)); delete seen.current[k] }
    for (const id of staleTabs(browserStatesNow(), open)) forgetTab(id) // a mark on a tab that never reported a page is not in `seen`
  }, [st.items])
  const holders = [...new Set(st.items.filter((i) => i.kind === 'botweb').map((i) => i.botId))]
  return <>{holders.map((b) => <FeedHold key={b} id={b} />)}</>
}

/** Keeps a Bot's browser feed open while it has a page, so "which tab did it act on" is known when its run ends, whatever the Stage is showing. */
function FeedHold({ id }: { id: string }) { useBrowserFeed(id, true); return null }
