import type { EntryBody, CodeEvent, CodePlanAnswerReq, CodePlanAnswerRes, CodeQuestionAnswerReq, CodeQuestionCard, CodeGiveRes, CodeOwnerSendRes, CodeTakeRes } from '@boathouse/protocol'
import { req } from '../../../api'

const B = '/api/claude-code/sessions'

/** The coding tab's routes. take/give/send are the owner-control routes (codeSession.ts); an older server 404s them and the tab stays read-only. */
export const tabApi = {
  events: (id: string, after: number) => req<CodeEvent[]>('GET', `${B}/${encodeURIComponent(id)}/events?after=${after}&limit=500`),
  /** The waiting session's approval as the gate holds it (full detail with its truncation marker). null once it is answered or when nothing waits. */
  approval: (id: string) => req<Extract<EntryBody, { kind: 'approval' }> | null>('GET', `${B}/${encodeURIComponent(id)}/approval`),
  /** Owner-only answers. A Claude plan settles the waiting ask; any other plan sends a message (409 unless the owner holds the session). */
  plan: (id: string, b: CodePlanAnswerReq) => req<CodePlanAnswerRes>('POST', `${B}/${encodeURIComponent(id)}/plan`, b),
  question: (id: string) => req<CodeQuestionCard | null>('GET', `${B}/${encodeURIComponent(id)}/question`),
  answerQuestion: (id: string, b: CodeQuestionAnswerReq) => req<{ ok: true }>('POST', `${B}/${encodeURIComponent(id)}/question`, b),
  take: (id: string) => req<CodeTakeRes>('POST', `${B}/${encodeURIComponent(id)}/take`),
  give: (id: string, botId?: string) => req<CodeGiveRes>('POST', `${B}/${encodeURIComponent(id)}/give`, botId ? { botId } : {}),
  send: (id: string, text: string, steer: boolean) => req<CodeOwnerSendRes>('POST', `${B}/${encodeURIComponent(id)}/send`, { text, ...(steer ? { steer } : {}) }),
}
