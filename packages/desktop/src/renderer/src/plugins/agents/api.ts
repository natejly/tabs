import type { Agent, BotCopyInfo, BotFileExport, BotFileView } from '@boathouse/protocol'
import { req } from '../../api'

const at = (id: string, what: string) => `/api/botfile/${encodeURIComponent(id)}/${what}`

export const botFileApi = {
  copyInfo: (id: string) => req<BotCopyInfo>('GET', at(id, 'copy')),
  duplicate: (id: string, b: { name: string; routines: string[]; heartbeat: boolean }) => req<Agent>('POST', at(id, 'duplicate'), b),
  exported: (id: string) => req<BotFileExport>('GET', at(id, 'export')),
  /** What a file holds, checked by the server. Makes nothing. */
  read: (text: string) => req<BotFileView>('POST', '/api/botfile/read', { text }),
  create: (b: { text: string; name: string; apps: string[]; routines: number[]; heartbeat: boolean }) => req<Agent>('POST', '/api/botfile/import', b),
}
