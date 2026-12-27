import type { CodeLinkedPr, CodeCaps, CodeControl, CodeControlRes, CodeElicitAnswer, CodeSetup, EntryBody, CodeAttachmentRef, CodeWithdrawn, CodeBotsRes, CodeEngineId, CodeEnginesRes, CodeEvent, CodeHandoffRes, CodePlanAnswerReq, CodePlanAnswerRes, CodeQuestionAnswerReq, CodeQuestionCard, CodeGoal, CodeOwnerSendRes, CodeSendExtras, CodeMode, CodeMentionsRes, CodePrsRes, CodeMergeBackRes, CodeProjectMoveReq, CodeSession } from '@boathouse/protocol'
import { rawFetch, rawOk, req } from '../../../api'
import { LONG_TIMEOUT_MS } from '../../../lib/net'

const B = '/api/claude-code/sessions'

/** The coding tab's routes. `send` is the owner's message route (codeSession.ts): always available, the starting Bot may be sending too. */
export const tabApi = {
  linkPr: (id: string, url: string) => req<CodeLinkedPr[]>('POST', `${B}/${encodeURIComponent(id)}/prs`, { url }),
  unlinkPr: (id: string, url: string) => req<CodeLinkedPr[]>('DELETE', `${B}/${encodeURIComponent(id)}/prs`, { url }),
  watchPr: (id: string, url: string, on: boolean) => req<CodeLinkedPr[]>('POST', `${B}/${encodeURIComponent(id)}/prs/watch`, { url, on }),
  /** /clear: forget the conversation, keep the session; `prompt` is the first message of the cleared one. */
  clear: (id: string, prompt = '') => req<unknown>('POST', `${B}/${encodeURIComponent(id)}/clear`, prompt ? { prompt } : {}),
  events: (id: string, after: number) => req<CodeEvent[]>('GET', `${B}/${encodeURIComponent(id)}/events?after=${after}&limit=500`),
  /** Live transcript (SSE): replay after `after`, then push. `liveEvents.ts` reads it. */
  eventStream: async (id: string, after: number, signal: AbortSignal) => rawOk(await rawFetch(`${B}/${encodeURIComponent(id)}/events/stream?after=${after}`, { headers: { accept: 'text/event-stream' }, signal })),
  /** The waiting session's approval as the gate holds it (full detail with its truncation marker). null once it is answered or when nothing waits. */
  approval: (id: string) => req<Extract<EntryBody, { kind: 'approval' }> | null>('GET', `${B}/${encodeURIComponent(id)}/approval`),
  /** Owner only. Engines that are installed, on and signed in, with their own models. */
  engines: () => req<CodeEnginesRes>('GET', '/api/claude-code/engines'),
  /** End this session and start a new one in the same worktree on another engine. */
  continueOn: (id: string, engine: CodeEngineId, model?: string, prompt?: string, profile?: string) => req<CodeHandoffRes>('POST', `${B}/${encodeURIComponent(id)}/continue`, { engine, ...(model ? { model } : {}), ...(profile && profile !== 'default' ? { profile } : {}), ...(prompt ? { prompt } : {}) }),
  /** Continue on another computer's Tabs server with the code (commits, edits, new files). Owner only; this copy becomes read-only. */
  continueOnMachine: (id: string, target: string, clone: boolean) => req<{ id: string; peer: string; machine: string }>('POST', `${B}/${encodeURIComponent(id)}/continue-on-machine`, { target, ...(clone ? { clone } : {}) }),
  /** A new worktree from the session's HEAD, or from the end of checkpoint `turn`. The original keeps running. */
  fork: (id: string, turn?: number) => req<CodeHandoffRes>('POST', `${B}/${encodeURIComponent(id)}/fork`, turn ? { turn } : {}),
  /** A side chat of this session (owner only): a new session in the same folder that starts from its record; hidden from the list. */
  side: (id: string, prompt: string) => req<CodeHandoffRes>('POST', `${B}/${encodeURIComponent(id)}/side`, { prompt }),
  /** The fork's or side chat's last reply goes into the session it came from. */
  mergeBack: (id: string) => req<CodeMergeBackRes>('POST', `${B}/${encodeURIComponent(id)}/merge-back`, {}),
  /** An idle session continues in another project's folder, or in a scratch folder (`scratch`). */
  moveProject: (id: string, to: CodeProjectMoveReq) => req<{ session: CodeSession }>('POST', `${B}/${encodeURIComponent(id)}/project`, to),
  /** Is the folder still there? (Check again.) */
  folder: (id: string) => req<{ gone: boolean; cwd: string }>('GET', `${B}/${encodeURIComponent(id)}/folder`),
  addBot: (id: string, botId: string) => req<CodeBotsRes>('POST', `${B}/${encodeURIComponent(id)}/bots`, { botId }),
  /** Give the session to another Bot: it joins and becomes the home, the sender leaves. */
  rehome: (id: string, botId: string, from: string) => req<CodeBotsRes>('POST', `${B}/${encodeURIComponent(id)}/rehome`, { botId, from }),
  removeBot: (id: string, botId: string) => req<CodeBotsRes>('DELETE', `${B}/${encodeURIComponent(id)}/bots/${encodeURIComponent(botId)}`),
  /** Owner-only answers. A Claude plan settles the waiting ask; any other plan sends a message to the session. */
  plan: (id: string, b: CodePlanAnswerReq) => req<CodePlanAnswerRes>('POST', `${B}/${encodeURIComponent(id)}/plan`, b),
  question: (id: string) => req<CodeQuestionCard | null>('GET', `${B}/${encodeURIComponent(id)}/question`),
  answerQuestion: (id: string, b: CodeQuestionAnswerReq) => req<{ ok: true }>('POST', `${B}/${encodeURIComponent(id)}/question`, b),
  /** Owner only: switch the session's model and/or effort. `now` = the engine took it at once, `next-turn` = from the next turn. A 409 says the engine cannot. */
  setModel: (id: string, b: { model?: string; effort?: string; fast?: boolean; ultrathink?: boolean; option?: { id: string; value: string } }) => req<{ applied: 'now' | 'next-turn'; model?: string; effort?: string; fast?: boolean; ultrathink?: boolean }>('POST', `${B}/${encodeURIComponent(id)}/model`, b),
  /** Owner only: change the mode a session runs at (its `startMode`), whoever started it. */
  setMode: (id: string, mode: CodeMode) => req<{ startMode: CodeMode }>('PATCH', `${B}/${encodeURIComponent(id)}/mode`, { mode }),
  send: (id: string, text: string, steer: boolean, extras?: CodeSendExtras, clientId?: string) => req<CodeOwnerSendRes>('POST', `${B}/${encodeURIComponent(id)}/send`, { ...(clientId ? { clientId } : {}), text, ...(steer ? { steer } : {}), ...(extras?.hold ? { hold: true } : {}), ...(extras?.attachments?.length ? { attachments: extras.attachments } : {}), ...(extras?.files?.length ? { files: extras.files } : {}), ...(extras?.sessions?.length ? { sessions: extras.sessions } : {}), ...(extras?.models?.length ? { models: extras.models } : {}), ...(extras?.prs?.length ? { prs: extras.prs } : {}) }),
  /** Owner only: "Send now" on the queued chip. The held messages go in as a steer; `sent: false` = nothing was held or the session cannot take it right now. A closed session says 409. */
  /** Take one waiting message back (Edit or Remove): its words, or 409 "Already sent". `seq` = the log position of its row. */
  withdraw: (id: string, seq: number) => req<{ ok: true } & CodeWithdrawn>('POST', `${B}/${encodeURIComponent(id)}/queued/${seq}`, {}),
  aside: (id: string, askId: string, answers?: string[]) => req<{ ok: true }>('POST', `${B}/${encodeURIComponent(id)}/aside`, { askId, ...(answers ? { answers } : {}) }),
  sendHeld: (id: string) => req<{ ok: true; sent: boolean }>('POST', `${B}/${encodeURIComponent(id)}/send-held`, {}),
  /** The file's own bytes, typed by what they are on the server. */
  upload: async (id: string, file: File): Promise<CodeAttachmentRef> => (await rawOk(await rawFetch(`${B}/${encodeURIComponent(id)}/attachments?name=${encodeURIComponent(file.name || 'pasted')}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file, timeoutMs: LONG_TIMEOUT_MS }))).json(),
  /** The start page's files, staged under a stage id before the session exists (the start request names it). */
  stageUpload: async (stage: string, file: File): Promise<CodeAttachmentRef> => (await rawOk(await rawFetch(`/api/claude-code/start-attachments?stage=${encodeURIComponent(stage)}&name=${encodeURIComponent(file.name || 'pasted')}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file, timeoutMs: LONG_TIMEOUT_MS }))).json(),
  stageRemove: (stage: string, aid: string) => req<{ ok: true }>('DELETE', `/api/claude-code/start-attachments/${encodeURIComponent(aid)}?stage=${encodeURIComponent(stage)}`),
  unattach: (id: string, aid: string) => req<{ ok: true }>('DELETE', `${B}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(aid)}`),
  /** Blob for a thumbnail. */
  attachment: async (id: string, aid: string): Promise<Blob> => (await rawOk(await rawFetch(`${B}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(aid)}`))).blob(),
  prs: (id: string, q: string) => req<CodePrsRes>('GET', `${B}/${encodeURIComponent(id)}/prs?q=${encodeURIComponent(q)}`),
  files: (id: string, q: string, agent?: string) => req<CodeMentionsRes>('GET', `${B}/${encodeURIComponent(id)}/mentions?q=${encodeURIComponent(q)}${agent ? `&agent=${encodeURIComponent(agent)}` : ''}`),
  goal: (id: string, text: string | null, key?: string) => req<{ goal: CodeGoal | null }>('PUT', `${B}/${encodeURIComponent(id)}/goal`, { text, ...(key ? { key } : {}) }), // `key`: this change's id, so a retried request is one change
  /** Owner only: Claude Code's own mid-session controls (codeClaude.ts). `applied`: now (SDK), typed (live terminal) or next-start (not running). */
  control: (id: string, c: CodeControl) => req<CodeControlRes>('POST', `${B}/${encodeURIComponent(id)}/control`, c),
  /** What Claude Code reports it offers this session: models, slash commands, agents, MCP servers, tools. */
  caps: (id: string) => req<CodeCaps>('GET', `${B}/${encodeURIComponent(id)}/caps`),
  /** Owner only: answer an MCP server's request (elicitation). */
  elicit: (id: string, a: CodeElicitAnswer) => req<{ ok: true }>('POST', `${B}/${encodeURIComponent(id)}/elicit`, a),
  /** The Claude Code setup the session runs with: memory files, hooks, permission rules, agents. */
  setup: (id: string) => req<CodeSetup & { userLoaded: boolean }>('GET', `${B}/${encodeURIComponent(id)}/setup`),
  memory: (id: string, path: string) => req<{ text: string }>('GET', `${B}/${encodeURIComponent(id)}/memory?path=${encodeURIComponent(path)}`),
  saveMemory: (id: string, path: string, text: string) => req<{ ok: true }>('PUT', `${B}/${encodeURIComponent(id)}/memory`, { path, text }),
  /** Claude Code's debug log (a session started with the debug option). */
  debugLog: (id: string) => req<{ text: string; on: boolean }>('GET', `${B}/${encodeURIComponent(id)}/debug-log`),
  /** A workflow's script (its Workflow call's own, or the file Claude Code kept). */
  workflowScript: (id: string, task: string) => req<{ script: string; path?: string; truncated: boolean }>('GET', `${B}/${encodeURIComponent(id)}/workflow-script?task=${encodeURIComponent(task)}`),
  /** Bash mode (`!cmd`): runs in the session's folder; the command and its output ride the next message. */
  bash: (id: string, command: string) => req<{ ok: boolean; code: number; output: string }>('POST', `${B}/${encodeURIComponent(id)}/bash`, { command }),
  mediaPath: (id: string, name: string): string => `${B}/${encodeURIComponent(id)}/media/${encodeURIComponent(name)}`,
  /** A file the agent sent (its send_to_owner tool); `download` asks for an attachment. */
  media: async (id: string, name: string, download?: { name: string }): Promise<Blob> => (await rawOk(await rawFetch(`${tabApi.mediaPath(id, name)}${download ? `?download=1&name=${encodeURIComponent(download.name)}` : ''}`, { timeoutMs: 10 * 60_000 }))).blob(),
  /** A picture a tool returned (its tool row's thumbnail). */
  toolImage: async (id: string, name: string): Promise<Blob> => (await rawOk(await rawFetch(`${B}/${encodeURIComponent(id)}/tool-images/${encodeURIComponent(name)}`))).blob(),

}
