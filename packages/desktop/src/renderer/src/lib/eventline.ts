import type { EntryBody } from '@boathouse/protocol'
import { requestPane } from './bus'
import { reveal } from './reveal'

type Open = NonNullable<Extract<EntryBody, { kind: 'event_line' }>['open']>

/** Click target for an event line: Settings, or the side panel when that is where the thing lives. */
export function openEventLine(open: Open, go: (target: string) => void, show: (id: string) => void = reveal, openCode?: (id: string) => void): void {
  switch (open.kind) {
    case 'routine':
      go('settings:bots')
      if (open.id) show(`routine-${open.id}`)
      return
    case 'memory':
      go('settings:memory')
      return
    case 'todo':
      requestPane('Details')
      return
    case 'subagent':
      requestPane('Details')
      return
    case 'code':
      if (openCode && open.id) openCode(open.id) // the task's Log in the side viewer; its card is in the chat
      return
  }
}
