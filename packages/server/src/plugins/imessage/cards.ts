import type { CardModel, CardSpec } from '@boathouse/protocol'
import type { ThreadData, ThreadsData } from './widgets.js'

// Server-built CardModels for the Messages widgets, mirroring the desktop messages.tsx. Input is the data after widgets.ts `parse`.
// Read-only: actions are always empty (sends stay on the messages_send hold/approval path). No times, so no timezone differences. Malformed data gives undefined (never throws).

const STALE = 'may be a few seconds behind'
const guard = <T>(f: (d: T) => CardModel | undefined): CardSpec => ({
  model(data) {
    try { return data && typeof data === 'object' && !Array.isArray(data) ? f(data as T) : undefined } catch { return undefined }
  },
})

export const imessageCards: Record<string, CardSpec> = {
  'imessage.threads': guard<ThreadsData>((d) => {
    if (!Array.isArray(d.threads)) return undefined
    const unread = d.threads.filter((t) => t.unread > 0).length
    const lines = d.threads.length ? [] : ['No conversations']
    if (d.stale) lines.push(STALE)
    return {
      title: 'Messages', ...(unread ? { chip: `${unread} unread` } : {}), lines, actions: [],
      rows: d.threads.map((t) => ({ id: t.id, title: t.title || t.handles[0] || 'Unknown', detail: t.last || undefined })),
    }
  }),
  'imessage.thread': guard<ThreadData>((d) => {
    if (!d.thread || typeof d.thread !== 'object' || !Array.isArray(d.messages)) return undefined
    const { handles } = d.thread
    const chip = d.thread.isGroup ? `${handles.length} people` : handles[0]
    const lines = d.messages.length ? [] : ['No messages']
    if (d.stale) lines.push(STALE)
    return {
      title: d.thread.title || handles[0] || 'Messages', ...(chip ? { chip } : {}), lines, actions: [],
      rows: d.messages.map((m) => ({
        id: String(m.id), title: m.fromMe ? 'Me' : m.sender || 'Unknown',
        detail: m.text ? (m.text.length > 600 ? `${m.text.slice(0, 600)}…` : m.text) : m.attachments > 0 ? '[attachment]' : undefined,
      })),
    }
  }),
}
