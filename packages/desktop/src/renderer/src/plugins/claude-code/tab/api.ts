import type { EntryBody, CodeEvent, CodeBotsRes, CodeOwnerSendRes } from '@boathouse/protocol'
import { req } from '../../../api'

const B = '/api/claude-code/sessions'

/** The coding tab's routes. `send` is the owner's message route (codeSession.ts): always available, the starting Bot may be sending too. */
export const tabApi = {
  events: (id: string, after: number) => req<CodeEvent[]>('GET', `${B}/${encodeURIComponent(id)}/events?after=${after}&limit=500`),
  /** The waiting session's approval as the gate holds it (full detail with its truncation marker). null once it is answered or when nothing waits. */
  approval: (id: string) => req<Extract<EntryBody, { kind: 'approval' }> | null>('GET', `${B}/${encodeURIComponent(id)}/approval`),
  addBot: (id: string, botId: string) => req<CodeBotsRes>('POST', `${B}/${encodeURIComponent(id)}/bots`, { botId }),
  removeBot: (id: string, botId: string) => req<CodeBotsRes>('DELETE', `${B}/${encodeURIComponent(id)}/bots/${encodeURIComponent(botId)}`),
  send: (id: string, text: string, steer: boolean) => req<CodeOwnerSendRes>('POST', `${B}/${encodeURIComponent(id)}/send`, { text, ...(steer ? { steer } : {}) }),
}
