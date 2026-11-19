import type { EntryBody } from '@boathouse/protocol'
import { requestPane } from './bus'

type Open = NonNullable<Extract<EntryBody, { kind: 'event_line' }>['open']>

/** Scroll a routine or task into view once its page has mounted. */
export function revealId(id: string): void {
  let n = 0
  const tick = () => {
    const el = document.getElementById(id)
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); return }
    if (++n < 12) setTimeout(tick, 50)
  }
  setTimeout(tick, 40)
}

/** Click target for an event line: Settings, or the side panel when that is where the thing lives. */
export function openEventLine(open: Open, go: (target: string) => void, reveal: (id: string) => void = revealId, openCode?: (id: string) => void): void {
  switch (open.kind) {
    case 'routine':
      go('settings:routines')
      if (open.id) reveal(`routine-${open.id}`)
      return
    case 'memory':
      go('settings:memory')
      return
    case 'todo':
      requestPane('Details')
      return
    case 'subagent':
      requestPane('Subagents', open.id)
      return
    case 'code':
      if (openCode && open.id) return openCode(open.id) // an ended session has no tab to focus: open the session itself
      requestPane('Coding', open.id)
      return
  }
}
