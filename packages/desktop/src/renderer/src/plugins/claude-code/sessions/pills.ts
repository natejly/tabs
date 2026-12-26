import type { CodeSession } from '@boathouse/protocol'
import { statusOf, type StatusSrc } from '../status'
import { watching } from './model'

/** The row pill (T3's thread status pill): one word and a tone. Precedence: asks first, then failure, then live work, then the unread finish. */
export interface Pill { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | undefined; kind: 'plan' | 'woke' | 'needs' | 'failed' | 'waiting' | 'connecting' | 'working' | 'watching' | 'completed' }
type Src = StatusSrc & Pick<CodeSession, 'unreadAt' | 'settledAt' | 'wokeAt' | 'linkedPrs'>

export const isUnread = (s: Pick<CodeSession, 'unreadAt' | 'settledAt'>): boolean => !!s.unreadAt && !s.settledAt

export function sessionPill(s: Src): Pill | undefined {
  const st = statusOf(s)
  if (st.kind === 'needs-you') return s.waiting?.toolName === 'ExitPlanMode' ? { label: 'Plan ready', tone: 'info', kind: 'plan' } : { label: 'Needs you', tone: 'warn', kind: 'needs' }
  if (st.kind === 'failed') return { label: 'Failed', tone: 'bad', kind: 'failed' }
  if (st.kind === 'waiting') return { label: s.notice?.kind === 'offline' ? 'Offline' : 'Waiting', tone: undefined, kind: 'waiting' }
  if (st.kind === 'running') return st.label === 'Starting' ? { label: 'Connecting', tone: undefined, kind: 'connecting' } : { label: 'Working', tone: 'info', kind: 'working' }
  if (watching(s)) return { label: 'Watching', tone: 'info', kind: 'watching' }
  if (s.wokeAt && isUnread(s)) return { label: 'Woke', tone: 'info', kind: 'woke' } // its snooze ended: until the owner opens it
  return isUnread(s) ? { label: 'Completed', tone: 'ok', kind: 'completed' } : undefined
}
