import type { CodeEvent, CodeGiveRes, CodeOwnerSendRes, CodeTakeRes } from '@boathouse/protocol'
import { req } from '../../../api'

const B = '/api/claude-code/sessions'

/** The coding tab's routes. take/give/send are the owner-control routes (codeSession.ts); an older server 404s them and the tab stays read-only. */
export const tabApi = {
  events: (id: string, after: number) => req<CodeEvent[]>('GET', `${B}/${encodeURIComponent(id)}/events?after=${after}&limit=500`),
  take: (id: string) => req<CodeTakeRes>('POST', `${B}/${encodeURIComponent(id)}/take`),
  give: (id: string, botId?: string) => req<CodeGiveRes>('POST', `${B}/${encodeURIComponent(id)}/give`, botId ? { botId } : {}),
  send: (id: string, text: string, steer: boolean) => req<CodeOwnerSendRes>('POST', `${B}/${encodeURIComponent(id)}/send`, { text, ...(steer ? { steer } : {}) }),
}
