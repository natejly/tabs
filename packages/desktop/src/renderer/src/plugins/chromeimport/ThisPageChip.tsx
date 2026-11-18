import { useEffect } from 'react'
import { emit } from '../../lib/bus'
import { onComposerSend } from '../../lib/composerHooks'
import { currentPage, useCurrentPage } from '../../lib/currentPage'
import { handOff, thisPageTask } from '../../lib/handOff'
import { notifyError, useApp } from '../../context'
import { Icon } from '../../components/icons'
import { currentItem, useStage } from '../../lib/stage'
import { HAND_TASK_DEFAULT } from '../../lib/webTab'
import './chromeimport.css'

/**
 * The "@ this page" chip in the composer while a page is open. Clicking puts "@this page " in the text; sending "@this page find a cheaper flight" hands the page
 * to this Bot with that task (lib/handOff.ts). It shares no login: the toolbar's sheet is where that is chosen. The page it means is `currentPage()` (lib/currentPage.ts).
 */
export function ThisPageChip({ agentId }: { agentId?: string }) {
  const page = useCurrentPage()
  const st = useStage()
  const front = st.shown ? currentItem(st) : undefined // the chip is for the page in front: it goes when a file, panel or Bot page is in front, or the Stage is hidden
  const { toast, agents } = useApp()
  useEffect(() => {
    if (!agentId) return
    return onComposerSend((id, text) => {
      const task = id === agentId ? thisPageTask(text) : null
      const p = currentPage()
      if (task === null || !p) return null // not a hand-off, or no page to hand off: it goes as a normal message
      const bot = agents.find((a) => a.id === id)
      const name = bot?.name
      return handOff(p, id, task || HAND_TASK_DEFAULT, false, { botName: name, busy: !!bot && bot.status !== 'idle', toast, move: (botId, url) => emit('page-handed-off', { botId, url }) }).catch((e) => { notifyError(e) })
    })
  }, [agentId, agents, toast])
  if (!agentId || !page || front?.kind !== 'web') return null
  return (
    <div className="tpc">
      <button type="button" className="tpc-chip" title={`This is your own page, shown in every chat. Send "@this page …" to hand it to ${agents.find((a) => a.id === agentId)?.name ?? 'this Bot'}.`} onClick={() => { emit('dictate-insert', { agentId, text: '@this page ' }) /* the composer inserts it at the cursor */ }}><Icon name="globe" size={12} />@ this page</button>
    </div>
  )
}
