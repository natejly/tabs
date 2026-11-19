import type { EntryBody, CodeEngineId, CodeEnginesRes, CodeEvent, CodeGiveRes, CodeHandoffRes, CodeOwnerSendRes, CodeTakeRes } from '@boathouse/protocol'
import { req } from '../../../api'

const B = '/api/claude-code/sessions'

/** The coding tab's routes. take/give/send are the owner-control routes (codeSession.ts); an older server 404s them and the tab stays read-only. */
export const tabApi = {
  events: (id: string, after: number) => req<CodeEvent[]>('GET', `${B}/${encodeURIComponent(id)}/events?after=${after}&limit=500`),
  /** The waiting session's approval as the gate holds it (full detail with its truncation marker). null once it is answered or when nothing waits. */
  approval: (id: string) => req<Extract<EntryBody, { kind: 'approval' }> | null>('GET', `${B}/${encodeURIComponent(id)}/approval`),
  /** Owner only. Engines that are installed, on and signed in, with their own models. */
  engines: () => req<CodeEnginesRes>('GET', '/api/claude-code/engines'),
  /** End this session and start a new one in the same worktree on another engine. */
  continueOn: (id: string, engine: CodeEngineId, model?: string, prompt?: string) => req<CodeHandoffRes>('POST', `${B}/${encodeURIComponent(id)}/continue`, { engine, ...(model ? { model } : {}), ...(prompt ? { prompt } : {}) }),
  /** A new worktree from the session's HEAD, or from the end of checkpoint `turn`. The original keeps running. */
  fork: (id: string, turn?: number) => req<CodeHandoffRes>('POST', `${B}/${encodeURIComponent(id)}/fork`, turn ? { turn } : {}),
  take: (id: string) => req<CodeTakeRes>('POST', `${B}/${encodeURIComponent(id)}/take`),
  give: (id: string, botId?: string) => req<CodeGiveRes>('POST', `${B}/${encodeURIComponent(id)}/give`, botId ? { botId } : {}),
  send: (id: string, text: string, steer: boolean) => req<CodeOwnerSendRes>('POST', `${B}/${encodeURIComponent(id)}/send`, { text, ...(steer ? { steer } : {}) }),
}
