import { useEffect } from 'react'
import type { Settings } from '@boathouse/protocol'
import { agentPageClosed, setAgentPage, stepPage, useAgentPageList, type AgentPage } from './agentPages'
import { floatId, floatOnly } from './floatPreview'
import { botWebHeld } from './botWeb'
import { itemOf, markUnseen, stageDispatch, stageGet, useStage } from './stage'

interface Where {
  /** The chat view is the one on screen. */
  active: boolean
  /** The items in the Stage's panes (none while it is hidden or parked under the float). */
  ids: string[]
  front: string | null
  narrow: boolean
  /** Full view. */
  strip: boolean
  /** The Stage is wide enough for two panes side by side. */
  roomy: boolean
  /** The Bot whose chat is selected (null in a crew). */
  botId: string | null
  mode: Settings['agentPages']
  /** Float-on-hide (Stage.tsx): it never changes where a new page appears. */
  autoFloat?: boolean
}

/** Puts the pages agents open where the owner is (lib/agentPages.ts has the rules). Never moves keyboard focus: the page is a background surface until clicked. */
export function useAgentPages(w: Where): void {
  const pages = useAgentPageList()
  const st = useStage()
  const shown = st.shown ? w.ids : []
  useEffect(() => {
    for (const p of pages.values()) {
      if (!p.item) continue
      if (!itemOf(stageGet(), p.item)) { agentPageClosed(p.item, false); continue }
      const tab = p.sessionId ? st.items.find((i) => i.kind === 'code' && i.ref === p.sessionId) : undefined
      const onScreen = w.active && (p.sessionId ? !!tab && shown.includes(tab.id) : w.botId === p.agentId)
      const now = floatId(), floating = now === p.item // live, not from the render: hiding the Stage floats its page in the same commit
      const { next, show } = stepPage(p, { onScreen, floating, visible: floating || shown.includes(p.item), replaced: now !== null && now !== p.item && [...pages.values()].some((o) => o.item === now) })
      if (!show) {
        if (next.pending && tab && !onScreen) markUnseen(tab.id) // the session's own tab says so too
        setAgentPage(next)
        continue
      }
      const up = present(p, w, shown, tab?.id)
      setAgentPage({ ...next, pending: false, want: up, seen: false, prev: undefined, floated: up && floatId() === p.item })
    }
  }) // every render of the Stage: the inputs are many and the work is a few map reads (setAgentPage ignores no-ops)
}

/** Shows `p.item`; false when the setting says not to. `tabId` is the session's tab (a Bot page has none). */
function present(p: AgentPage, w: Where, shown: string[], tabId: string | undefined): boolean {
  const float = () => { floatOnly(p.item); return true }
  const mode = w.mode
  if (mode === 'off') return false
  const s = stageGet()
  // One view per session or Bot: a newer page takes the older one's place, unless the owner is using it.
  if (p.prev && !botWebHeld(p.prev.slice(p.prev.indexOf(':') + 1))) {
    if (floatId() === p.prev) return float()
    if (shown.includes(p.prev)) {
      const at = s.split?.ids.indexOf(p.prev) ?? -1, cur = s.current
      if (at >= 0) { stageDispatch({ t: 'fillPane', index: at, id: p.item }); if (cur && cur !== p.prev) stageDispatch({ t: 'focus', id: cur }) } else stageDispatch({ t: 'focus', id: p.item })
      return true
    }
  }
  if (mode === 'floating' || w.narrow) return float()
  if (tabId) { // beside the session's tab, when there is width for two and no other split to disturb
    if (s.split || s.current !== tabId || !w.roomy) return float()
    stageDispatch({ t: 'split', id: p.item, with: tabId, side: 'right', focus: tabId })
    return true
  }
  // Beside a Bot's chat: the Stage opens on it, but never over something the owner has in front.
  const front = w.front ? itemOf(s, w.front) : undefined
  const typingThere = !!document.activeElement?.closest('.stage')
  if (w.strip || typingThere || (s.shown && front && front.kind !== 'newtab')) return float()
  stageDispatch({ t: 'focus', id: p.item })
  return true
}
