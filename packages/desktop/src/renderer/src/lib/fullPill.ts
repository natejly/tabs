import { presenceLine } from './visibility'

/** The pill's one status line in full screen: what the Bot is doing (shimmer), that it waits on you, or its latest reply. */
export function pillLine(a: { status?: string; activity?: string; reply?: string; pending: number }): { text: string; shimmer: boolean } {
  const busy = a.status === 'working' || a.status === 'thinking'
  if (a.pending > 0 || a.status === 'waiting') return { text: a.pending > 1 ? `${a.pending} approvals waiting` : 'Needs your approval', shimmer: false }
  if (busy) return { text: presenceLine(true, a.activity) || 'Thinking', shimmer: true }
  const r = a.reply?.replace(/```[\s\S]*?```/g, ' code ').replace(/[*_`#>]+/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim()
  return { text: r || 'Ready', shimmer: false }
}
