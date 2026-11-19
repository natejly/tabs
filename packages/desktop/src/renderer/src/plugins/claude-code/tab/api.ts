import type { EntryBody, CodeEvent, CodeBotsRes, CodePlanAnswerReq, CodePlanAnswerRes, CodeQuestionAnswerReq, CodeQuestionCard, CodeOwnerSendRes, PermissionStep } from '@boathouse/protocol'
import { req } from '../../../api'

const B = '/api/claude-code/sessions'

/** The coding tab's routes. `send` is the owner's message route (codeSession.ts): always available, the starting Bot may be sending too. */
export const tabApi = {
  events: (id: string, after: number) => req<CodeEvent[]>('GET', `${B}/${encodeURIComponent(id)}/events?after=${after}&limit=500`),
  /** The waiting session's approval as the gate holds it (full detail with its truncation marker). null once it is answered or when nothing waits. */
  approval: (id: string) => req<Extract<EntryBody, { kind: 'approval' }> | null>('GET', `${B}/${encodeURIComponent(id)}/approval`),
  addBot: (id: string, botId: string) => req<CodeBotsRes>('POST', `${B}/${encodeURIComponent(id)}/bots`, { botId }),
  removeBot: (id: string, botId: string) => req<CodeBotsRes>('DELETE', `${B}/${encodeURIComponent(id)}/bots/${encodeURIComponent(botId)}`),
  /** Owner-only answers. A Claude plan settles the waiting ask; any other plan sends a message to the session. */
  plan: (id: string, b: CodePlanAnswerReq) => req<CodePlanAnswerRes>('POST', `${B}/${encodeURIComponent(id)}/plan`, b),
  question: (id: string) => req<CodeQuestionCard | null>('GET', `${B}/${encodeURIComponent(id)}/question`),
  answerQuestion: (id: string, b: CodeQuestionAnswerReq) => req<{ ok: true }>('POST', `${B}/${encodeURIComponent(id)}/question`, b),
  /** Owner only: change the mode an owner-started session runs at (its `startMode`). */
  setMode: (id: string, mode: PermissionStep) => req<{ startMode: PermissionStep }>('PATCH', `${B}/${encodeURIComponent(id)}/mode`, { mode }),
  send: (id: string, text: string, steer: boolean) => req<CodeOwnerSendRes>('POST', `${B}/${encodeURIComponent(id)}/send`, { text, ...(steer ? { steer } : {}) }),
}
