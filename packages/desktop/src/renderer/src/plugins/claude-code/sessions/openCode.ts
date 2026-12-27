import type { CodeSession } from '@boathouse/protocol'
import { itemFor, openItem } from '../../../lib/stage'

/** Open a coding session as its own tab under `botId`, the Bot whose panel it is opened from, so the chat stays put (⌘-click opens it beside). The session's home Bot (`agentId`) is not used: opening a tab is a view, not a join. */
export const openCode = (s: Pick<CodeSession, 'id' | 'title'>, botId: string, beside = false): void => openItem(itemFor({ type: 'code', id: s.id, title: s.title }, botId), beside ? { beside: true } : {})
