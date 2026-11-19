import type { EntryBody, CodeAttachmentRef, CodeEvent, CodePlanAnswerReq, CodePlanAnswerRes, CodeQuestionAnswerReq, CodeQuestionCard, CodeGiveRes, CodeGoal, CodeOwnerSendRes, CodeSendExtras, CodeTakeRes } from '@boathouse/protocol'
import { rawFetch, rawOk, req } from '../../../api'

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
  send: (id: string, text: string, steer: boolean, extras?: CodeSendExtras) => req<CodeOwnerSendRes>('POST', `${B}/${encodeURIComponent(id)}/send`, { text, ...(steer ? { steer } : {}), ...(extras?.attachments?.length ? { attachments: extras.attachments } : {}), ...(extras?.files?.length ? { files: extras.files } : {}) }),
  /** The file's own bytes, typed by what they are on the server. */
  upload: async (id: string, file: File): Promise<CodeAttachmentRef> => (await rawOk(await rawFetch(`${B}/${encodeURIComponent(id)}/attachments?name=${encodeURIComponent(file.name || 'pasted')}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file }))).json(),
  unattach: (id: string, aid: string) => req<{ ok: true }>('DELETE', `${B}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(aid)}`),
  /** Blob for a thumbnail. */
  attachment: async (id: string, aid: string): Promise<Blob> => (await rawOk(await rawFetch(`${B}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(aid)}`))).blob(),
  files: (id: string, q: string) => req<{ files: string[] }>('GET', `${B}/${encodeURIComponent(id)}/mentions?q=${encodeURIComponent(q)}`),
  goal: (id: string, text: string | null) => req<{ goal: CodeGoal | null }>('PUT', `${B}/${encodeURIComponent(id)}/goal`, { text }),
}
