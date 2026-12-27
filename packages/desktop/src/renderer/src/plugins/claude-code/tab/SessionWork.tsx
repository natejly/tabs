import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import { useMemo, type RefObject } from 'react'
import { BackgroundWork } from '../../../components/BackgroundWork'
import { emit } from '../../../lib/bus'
import { openSubagentTab } from './subagentRef'
import { tabApi } from './api'
import { callOf, showAgent, backgroundItems } from './backgroundItems'

/** The "Waiting on ..." row of a coding session, directly above its message box. */
export function SessionWork({ s, events, col, toTab }: { s: CodeSession; events: CodeEvent[]; /** The tab's column: the transcript to jump in. */ col: RefObject<HTMLElement>; /** A click on a subagent opens its tab (Settings > Chat). */ toTab: boolean }) {
  const { live, tasks, model, pty, caps } = s
  const items = useMemo(() => backgroundItems({ live, tasks, model, pty, caps }, events), [live, tasks, model, pty, caps, events])
  const openTab = (id: string, label: string) => openSubagentTab(s, { id: callOf(s, id), label })
  return (
    <BackgroundWork
      items={items}
      onStop={(id) => tabApi.control(s.id, { op: 'stopTask', value: id }).finally(() => emit('code:update', { sessionId: s.id }))}
      onOpen={(i) => openTab(i.id, i.label)}
      onShow={(i) => { if (!showAgent(col.current, callOf(s, i.id), { toTab })) openTab(i.id, i.label) }} // scrolled out of the loaded transcript: its own tab holds it
    />
  )
}
