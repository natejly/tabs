import type {
  Agent, AgentInput, ApprovalResolution, BoxResponse, ImageInput, InterruptResponse, LibraryDocument, Machine,
  Memory, Routine, SendPromptResponse, ServerConnection, Settings, Task, TranscriptResponse,
} from '@grokbot/protocol'
import type { DesktopApi } from '@grokbot/protocol'

declare global {
  interface Window { desktop: DesktopApi }
}

let connPromise: Promise<ServerConnection> | null = null
/** Server URL + token come only from the preload bridge. Retries after a failure. */
export function getConnection(): Promise<ServerConnection> {
  connPromise ??= window.desktop.getServerConnection().catch((e) => {
    connPromise = null
    throw e
  })
  return connPromise
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const conn = await getConnection()
  const res = await fetch(conn.url + path, {
    method,
    headers: { authorization: `Bearer ${conn.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) {
    let msg = text || res.statusText
    try { msg = JSON.parse(text).error ?? msg } catch { /* plain text */ }
    throw new ApiError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg))
  }
  return (text ? JSON.parse(text) : undefined) as T
}

/** List endpoints may return a bare array or `{ <key>: [...] }`; accept both. */
const list = <T>(x: unknown, key: string): T[] =>
  Array.isArray(x) ? (x as T[]) : ((x as Record<string, T[]> | null)?.[key] ?? [])
const q = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v))
  const str = s.toString()
  return str ? `?${str}` : ''
}

export const api = {
  // agents
  agents: async () => list<Agent>(await req('GET', '/api/agents'), 'agents'),
  createAgent: (input: AgentInput) => req<Agent>('POST', '/api/agents', input),
  updateAgent: (id: string, input: AgentInput) => req<Agent>('PATCH', `/api/agents/${id}`, input),
  deleteAgent: (id: string) => req<void>('DELETE', `/api/agents/${id}`),
  freshSession: (id: string) => req<unknown>('POST', `/api/agents/${id}/fresh`),
  transcript: (id: string, before?: number, limit = 100) =>
    req<TranscriptResponse>('GET', `/api/agents/${id}/transcript${q({ before, limit })}`),
  // chat
  sendPrompt: (agentId: string, text: string, images?: ImageInput[]) =>
    req<SendPromptResponse>('POST', '/api/sendPrompt', {
      agentId, messageId: crypto.randomUUID(), text, ...(images?.length ? { images } : {}),
    }),
  interrupt: (agentId: string) => req<InterruptResponse>('POST', '/api/interrupt', { agentId }),
  resolveApproval: (approvalId: string, resolution: ApprovalResolution) =>
    req<unknown>('POST', `/api/approvals/${approvalId}/resolve`, { resolution }),
  // tasks / routines / memories
  tasks: async (agentId?: string) => list<Task>(await req('GET', `/api/tasks${q({ agentId })}`), 'tasks'),
  cancelTask: (id: string) => req<unknown>('POST', `/api/tasks/${id}/cancel`),
  routines: async (agentId?: string) => list<Routine>(await req('GET', `/api/routines${q({ agentId })}`), 'routines'),
  setRoutinePaused: (id: string, paused: boolean) => req<Routine>('PATCH', `/api/routines/${id}`, { paused }),
  deleteRoutine: (id: string) => req<void>('DELETE', `/api/routines/${id}`),
  runRoutine: (id: string) => req<unknown>('POST', `/api/routines/${id}/run`),
  memories: async (agentId?: string) => list<Memory>(await req('GET', `/api/memories${q({ agentId })}`), 'memories'),
  deleteMemory: (id: string) => req<void>('DELETE', `/api/memories/${id}`),
  // library
  documents: async () => list<LibraryDocument>(await req('GET', '/api/documents'), 'documents'),
  document: (id: string) => req<LibraryDocument>('GET', `/api/documents/${id}`),
  deleteDocument: (id: string) => req<void>('DELETE', `/api/documents/${id}`),
  // settings / machines / box
  settings: () => req<Settings>('GET', '/api/settings'),
  saveSettings: (s: Settings) => req<Settings>('PUT', '/api/settings', s),
  machines: async () => list<Machine>(await req('GET', '/api/machines'), 'machines'),
  box: (agentId: string) => req<BoxResponse>('GET', `/api/agents/${agentId}/box`),
  resetBox: (agentId: string) => req<unknown>('POST', `/api/agents/${agentId}/box/reset`),
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
