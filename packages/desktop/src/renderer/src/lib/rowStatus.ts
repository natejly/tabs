import { CALLS } from './bean'

/** The one status a sidebar row shows. Precedence: error > needs you > running > unread > none. */
export type RowState = 'error' | 'needs' | 'running' | 'unread' | 'none'

export function rowState(i: { error?: boolean; needsYou?: boolean; status?: string; unread?: boolean }): RowState {
  if (i.error) return 'error'
  if (i.needsYou) return 'needs'
  if (i.status === 'working' || i.status === 'thinking') return 'running'
  return i.unread ? 'unread' : 'none'
}

/** Words for the mark's aria-label, the row tooltip and the tile's description (rowing calls where they exist). */
export function rowWords(s: RowState, status?: string): string | undefined {
  if (s === 'error') return 'Hit an error'
  if (s === 'needs') return 'Needs your OK'
  if (s === 'running') return CALLS[status === 'thinking' ? 'thinking' : 'working']
  return s === 'unread' ? 'Unread messages' : undefined
}
