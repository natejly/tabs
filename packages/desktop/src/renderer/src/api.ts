import type { ImportResult } from './components/onboarding/sections/projectsLogic'
import { type MissionView, type BackgroundModelInfo, type BladePattern, type AuditEvent, type ContextBlock, type ContextOverride, type ContextResponse, type CtxPanelResponse, type ExactRequest, type SystemPromptResponse, type Proactivity, type UsageLimitsResponse, type UsageResetRequest, type UsageResetResult, type UsageSourcesResponse, type SecretProviderView, type SecretProviderBody, type SecretCheckResult, type UsageRange, type UsageRangeResponse, type UsageResponse, type WidgetActionResponse, type ViewingRef, type WebPageRef, type BotExchange, type Crew, type CrewFloor, type MentionChip, type CrewLayout, type CrewsState, type ReactionEmoji, type TranscriptionInfo, type LocalWhisperStatus, type VoiceInfo, type ExistingModel, type ChatPrefs, type ChatPrefsView } from '@tabs/protocol'
import type { HostPressure, IntegrationsResponse, QuietHours } from '@tabs/protocol'
import type { Diagnostics } from './lib/hostPressure'
import type { OtlpCheck, OtlpInfo, Resources, Signal } from './lib/resources'
import { redact } from '@tabs/protocol/redact'
import type { RoutineRun } from './plugins/routines/runs'
import type { RoutineUsed } from './plugins/routines/used'
import type { HealthSummary } from './lib/health'
import type { MemoryImportPreview } from './plugins/memory/importText'
import type {
  ProviderUpdateState, Agent, AgentInput, PairScope, AppRow, ClaudePlanSignin, ClaudePlanStatus, CodeEngineId, ApprovalResolution, ChatRule, PendingApproval, AttachmentRef, BindStatus, BotFile, BotFileVersion, CommandsSetting, Device, DeviceCommands, InstanceInfo, PairStartResponse, CapabilitySlot, SlotId, FileTree, TrashItem, BoxResponse, BoxInfo, BoxPrefs, BoxState, SetupBoxStatus, DisplayResponse, Canvas, CanvasVersion, ConnectStep, ImageInput, InterruptResponse, LibraryDocument, LibraryPage, Machine,
  MemoryLine, ModelCapsInfo, PackageInfo, PluginInfo, RoutineTrigger, PackagePreview, ProviderId, ProviderInfo, Routine, SearchHit, SendPromptResponse, ServerConnection, Settings, Skill, SkillCandidate, SkillDetail, StageResponse, CatalogResponse, RecommendedResponse, Suggestion, Task, ToolPolicy, TranscriptResponse,
} from '@tabs/protocol'
import type { Bookmark, BotLogin, CopiedLogin, OnboardingStatus, OnboardingStep, ChromeExpiry, ChromeGrant, ChromeImportResult, ChromeLogin, ChromeWebShare, ChromeOrigin, ChromeProfile, DesktopApi, ImsgPerson, ImsgRecipient } from '@tabs/protocol'
import type { LogRow, SecretBody, SecretRow, VaultTool } from './plugins/vault/lib'
import type { ImsgPermissions } from './lib/imessage'
import { DEFAULT_MEETING_PREFS, type Meeting, type MeetingAssistKind, type MeetingHint, type MeetingLive, type MeetingNotesView, type MeetingPrefs, type MeetingSegment, type MeetingSetup, type MeetingSpeaker, type RetrievalHit, type UpcomingMeeting, type ThemTrack } from '@tabs/protocol'
import { MOCK_SETUP } from './plugins/meetings/lib/mock'
import { isMock, mockAttachment, mockBytes, mockFiles, mockGrid, mockImsgPeople, mockImsgPermissions, mockImsgRecipients, mockUpload } from './lib/mock'
import { emit } from './lib/bus'
import { approvalPath } from './lib/peerApprovals'
import { setWorkspace } from './lib/workspace'
import type { DocDiff } from './lib/docDiff'
import { devModeOn } from './lib/devMode'
import { ApiError, DEFAULT_TIMEOUT_MS, LONG_TIMEOUT_MS, UPLOAD_IDLE_MS, uploadSettleMs, ApiTimeoutError, fetchWithTimeout, guardUpload, limiter, request, withAuthRetry, type ReqEnv } from './lib/net'
import { setAuthExpired } from './lib/authState'
import { FILE_OFFLINE_ERROR, isNetworkError, OFFLINE_ERROR, shownError } from './lib/visibility'

declare global {
  interface Window { desktop: DesktopApi }
}

let connPromise: Promise<ServerConnection> | null = null
/** Server URL + token come only from the preload bridge. Retries after a failure. */
export function getConnection(): Promise<ServerConnection> {
  connPromise ??= window.desktop.getServerConnection().then((c) => (setWorkspace(c.workspace, c.url), c)).catch((e) => {
    connPromise = null
    throw e
  })
  return connPromise
}

export { ApiError, ApiTimeoutError } from './lib/net'

/** `GET /api/apps/mcp/servers/:id` */
export interface McpFolder { path: string; write: boolean }
export interface McpStdioInfo { commandLine: string; sandboxed: boolean; folders: McpFolder[]; envNames: string[]; status: { state: 'idle' | 'starting' | 'running' | 'backoff' | 'stopped'; reason?: string; since?: number; tail?: string } }
export interface McpServerInfo { url: string; stdio?: McpStdioInfo; lastConnectedAt?: number; skipped?: string[]; diff?: { added: string[]; removed: string[]; changed: string[] }; pendingHash?: string }
/** `POST /api/apps/mcp/local` (owner only): the review step lists the tools; `step: 'approve'` stores them. */
export interface McpLocalReview { step: 'review'; commandLine: string; sandboxed: boolean; folders: McpFolder[]; envNames: string[]; tools: { name: string; description: string }[]; hash: string; skipped?: string[] }
export type GoogleLevel = 'off' | 'read' | 'draft' | 'full'
export type GooglePerms = Record<'gmail' | 'calendar' | 'drive', GoogleLevel>
/** `GET /api/apps/google/accounts` (holdSeconds arrives with a later server; missing means 90) */
export interface GoogleAccount { id: string; email: string; label?: string; color: string; invalid: boolean; connectedAt: number; holdSeconds?: number; perms?: GooglePerms; needsGrant?: boolean }
/** `GET /api/apps/google/client`: the OAuth client Google sign-in uses (the secret is never returned) */
export interface GoogleClientInfo { configured: boolean; source: 'settings' | 'env' | 'builtin' | null; clientId?: string }
/** `GET /api/apps/google/accounts/:id/calendars`: `included` is what Tabs reads (the owner's override, else Google's own flag) */
export interface GoogleCalendar { id: string; name: string; color?: string; googleSelected: boolean; included: boolean }
export interface GoogleBotPrefs { allowed: string[] | null; default: string | null }
/** `GET /api/apps/notify` (the topic is masked) */
export interface NotifyView { configured: boolean; provider: string; server: string; topic?: string }
export interface BotIdSuggestion {
  name: string; role: string; color: string; blade: BladePattern
  overlap?: { agentId: string; name: string; role: string; score: number }
}
export type AgentPatch = AgentInput & { proactivity?: Proactivity; /** null = use the Settings default. */ agentBox?: string | null }

const PREWARM_MIN_GAP_MS = 60_000
const lastPrewarm = new Map<string, number>()

let refreshing: Promise<boolean> | null = null
let isRemote = true
/** A 401 on a paired computer: ask main to rotate the device token once (shared by every caller in flight). True = a fresh token is in use. */
export function refreshAuth(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const r = await window.desktop.refreshAuth?.()
      if (r) isRemote = r.remote !== false
      if (r && r.remote === false) return false // the local server has no device token to rotate
      if (!r?.ok) return false
      connPromise = null // the next getConnection reads the rotated token
      return true
    } catch { return false } finally { setTimeout(() => { refreshing = null }, 0) }
  })()
  return refreshing
}
const authEnv = (): Pick<ReqEnv, 'refresh' | 'onAuthExpired' | 'onAuthOk'> => ({ refresh: refreshAuth, onAuthExpired: expiredOnRemote, onAuthOk: () => setAuthExpired(false) })
/** Only a paired (remote) computer can be "signed out"; a 401 from the local server is not something Pair again fixes. */
export function expiredOnRemote(): void { if (isRemote) setAuthExpired(true) }

/** Authenticated fetch against the server with no JSON handling (audio upload / audio download). `timeoutMs` covers the wait for response headers (default 30 s; 0 = none); a streaming body is not cut. */
export async function rawFetch(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  return withAuthRetry(authEnv(), async () => {
    const conn = await getConnection()
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${conn.token}`)
    const res = await fetchWithTimeout(fetch, conn.url + path, { ...init, headers })
    if (res.status === 401) throw new ApiError(401, 'unauthorized')
    return res
  })
}

export async function rawOk(res: Response): Promise<Response> {
  if (res.ok) return res
  const text = await res.text()
  let msg = text || res.statusText
  try { const j = JSON.parse(text); msg = j.message ?? j.error ?? msg } catch { /* plain text */ }
  throw new ApiError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg))
}

export const transcriptionInfo = async (): Promise<TranscriptionInfo> => (await rawOk(await rawFetch('/api/transcription'))).json()
export const transcriptionLocal = async (): Promise<LocalWhisperStatus> => (await rawOk(await rawFetch('/api/transcription/local'))).json()
export const installWhisper = async (): Promise<void> => { await rawOk(await rawFetch('/api/transcription/local/install', { method: 'POST', timeoutMs: LONG_TIMEOUT_MS })) }
export const setWhisperModel = async (model: string): Promise<LocalWhisperStatus> => (await rawOk(await rawFetch('/api/transcription/local/model', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) }))).json()
const jsonInit = (method: string, body?: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
export const existingWhisperModels = async (): Promise<ExistingModel[]> => ((await (await rawOk(await rawFetch('/api/transcription/local/existing'))).json()) as { files: ExistingModel[] }).files
export const linkWhisperModel = async (model: string, path: string): Promise<LocalWhisperStatus> => (await rawOk(await rawFetch('/api/transcription/local/link', jsonInit('POST', { model, path })))).json()
export const removeWhisperModel = async (model: string): Promise<LocalWhisperStatus> => (await rawOk(await rawFetch(`/api/transcription/local/models/${encodeURIComponent(model)}`, { method: 'DELETE' }))).json()
export const unloadWhisper = async (): Promise<LocalWhisperStatus> => (await rawOk(await rawFetch('/api/transcription/local/unload', { method: 'POST' }))).json()
/** Tell the server a Talk call opened or closed, so a Bot's voice_handback knows whether anyone is listening. */
export const voiceCall = async (agentId: string, live: boolean): Promise<void> => { await rawOk(await rawFetch('/api/voice/call', jsonInit('POST', { agentId, live }))) }
export const voiceInfo = async (): Promise<VoiceInfo> => (await rawOk(await rawFetch('/api/voice'))).json()
/** Dictation: one recorded clip (or, with `partial`, the clip so far) to text. */
export async function transcribe(blob: Blob, o: { partial?: boolean; language?: string; engine?: 'local' | 'openai'; signal?: AbortSignal } = {}): Promise<string> {
  const qs = new URLSearchParams()
  if (o.partial) qs.set('partial', '1')
  if (o.language) qs.set('language', o.language)
  if (o.engine) qs.set('engine', o.engine)
  const res = await rawOk(await rawFetch(`/api/voice/transcribe${qs.size ? `?${qs}` : ''}`, { method: 'POST', headers: { 'content-type': blob.type }, body: blob, signal: o.signal, timeoutMs: LONG_TIMEOUT_MS }))
  return ((await res.json()) as { text: string }).text
}

/** Talk mode: one chunk of a reply as WAV audio in the cloud voice (`POST /api/voice/speak`; 503 `no_key` until a key exists). */
export async function speakAudio(text: string, voice: string, speed: number | undefined, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await rawOk(await rawFetch('/api/voice/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, voice, ...(speed ? { speed } : {}) }), signal, timeoutMs: LONG_TIMEOUT_MS }))
  return res.arrayBuffer()
}

/** A webhook routine's hardening config (P76) and one logged request. */
export interface HookCfg {
  template?: string; hmacHeader?: string; hmacEncoding?: 'hex' | 'base64'; hmacPrefix?: string; hmac?: boolean
  filters?: { path: string; op: 'eq' | 'ne' | 'contains' | 'startsWith' | 'in' | 'exists'; value?: string }[]
  dedupePath?: string; coalesceSec?: number; coalescePath?: string; skipOlderSec?: number
}
export interface HookDelivery { at: number; outcome: string; signature: 'none' | 'ok' | 'bad'; query: Record<string, string>; headers: Record<string, string>; body: string; prompt?: string }
export function req<T>(method: string, path: string, body?: unknown, raw?: { type: string; data: BodyInit }, asText = false, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  return request<T>({ fetch: (...a) => fetch(...a), getConnection, platform: window.desktop.environment.platform, ...authEnv() }, method, path, body, raw, asText, timeoutMs)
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

const uploads = limiter(3)
/** Multipart upload with progress (fetch can't report upload progress). Never sets Content-Type: the browser adds the boundary. */
async function upload<T>(path: string, agentId: string, file: File, onProgress?: (fraction: number) => void, ownerKind?: 'crew', folder?: string, web?: WebPageRef): Promise<T> {
  const body = new FormData()
  body.set('agentId', agentId)
  if (ownerKind) body.set('ownerKind', ownerKind)
  if (folder) body.set('folder', folder)
  if (web) { // a Browser tab's page: the server marks the attachment untrusted (reading it taints the turn) and keeps the page fields for the chip and the model's data block
    body.set('source', 'web'); body.set('pageTitle', web.title); body.set('pageUrl', web.url)
    if (web.selection) body.set('pageSelection', web.selection)
    if (web.chars) body.set('pageChars', String(web.chars))
    if (web.element) body.set('pageElement', JSON.stringify(web.element))
  }
  body.set('file', file)
  const once = async () => {
  const conn = await getConnection()
  return new Promise<T>((resolve, reject) => {
    const x = new XMLHttpRequest()
    // No progress for a while (half-open path): abort so the caller's failure path runs instead of hanging.
    const g = guardUpload({ idleMs: UPLOAD_IDLE_MS, onTimeout: () => { x.abort(); reject(new ApiTimeoutError(UPLOAD_IDLE_MS, 'The upload stalled. Check the connection and try again.')) } })
    x.open('POST', conn.url + path)
    x.setRequestHeader('authorization', `Bearer ${conn.token}`)
    x.upload.onprogress = (e) => { g.progress(); if (e.lengthComputable) onProgress?.(e.loaded / e.total) }
    x.upload.onload = () => g.progress(uploadSettleMs(file.size)) // the body is sent: now the idle clock covers the server's reply
    x.onerror = () => { g.done(); reject(new ApiError(0, 'Upload failed. Is the server reachable?')) }
    x.onload = () => {
      g.done()
      let msg: unknown = x.responseText
      try { const j = JSON.parse(x.responseText); if (x.status < 300) return resolve(j as T); msg = j.error ?? msg } catch { /* plain text */ }
      reject(new ApiError(x.status, typeof msg === 'string' && msg ? msg : `Upload failed (${x.status})`))
    }
    x.send(body)
  })
  }
  return uploads(() => withAuthRetry(authEnv(), once))
}
/** Original bytes (blob route, following the redirect from /api/files/:id/blob). */
const bytes = async (path: string): Promise<ArrayBuffer> => (isMock() ? mockBytes(path) : (await original(path)).arrayBuffer())
/** The same as a Blob: the browser keeps a big one on disk, so prefer it for a file that is only passed on (saved, attached). */
const blob = async (path: string): Promise<Blob> => (isMock() ? new Blob([await mockBytes(path)]) : (await original(path)).blob())
async function original(path: string): Promise<Response> {
  const conn = await getConnection()
  const res = await fetch(conn.url + path, { headers: { authorization: `Bearer ${conn.token}` } })
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? 'The original file is gone.' : `Could not load the file (${res.status})`)
  return res
}
/** Server-rendered preview (404 = none). */
async function thumb(type: string, id: string, v?: number): Promise<Blob> {
  const conn = await getConnection()
  const res = await fetch(`${conn.url}/api/thumb/${type}/${encodeURIComponent(id)}${v ? `?v=${v}` : ''}`, { headers: { authorization: `Bearer ${conn.token}` } })
  if (!res.ok) throw new ApiError(res.status, 'No preview')
  return res.blob()
}
export interface GenUiMeta { id: string; agentId: string; title: string; version: number; createdAt: number; updatedAt: number; fallback: string; sessionId: string; tainted?: boolean; source?: string }
export type GenUiItem = GenUiMeta & { spec: string; data?: unknown }
export interface Grid { sheets: string[]; rows: string[][]; formulas?: (string | undefined)[][]; truncated?: boolean }
export interface SlidesDoc { slides: { title: string; text: string[]; notes: string }[]; total: number; warnings: string[] }
export interface DocxDoc { html: string; truncated: boolean; warnings: string[] }
export type AttachmentDetail = AttachmentRef & { text: string; sheets?: string[]; mediaType: string; blobId?: string }
/** An attached recording's transcript (server: plugins/files/audio.ts). `none`: not started. `model`: the speech model a finished text was made with; with any state but `ready` that is an older transcript that is still there. `running` without `model`: `text` is the part that is done. */
export interface AttachmentTranscript { state: 'ready' | 'running' | 'waiting' | 'failed' | 'unavailable' | 'none'; text?: string; model?: string; message?: string; atMs?: number; totalMs?: number }

/** Sends whose request is still in flight: a Stop names them so the server can drop one it has not seen yet (it has no run id until then). */
const sending = new Set<string>()
function sendingOne<T>(id: string, f: (id: string) => Promise<T>): Promise<T> {
  sending.add(id)
  return f(id).finally(() => sending.delete(id))
}

export type BrowserBackend = 'auto' | 'app' | 'cloud'
export interface BotBackendInfo { backend: BrowserBackend | null; effective: BrowserBackend; global: BrowserBackend; running: 'app' | 'cloud' | null; appConnected: boolean }
export interface OpenVsxHit { ext: string; name: string; description: string; version: string; downloads: number; rating: number; ratings: number; updated: string; url: string; icon?: string }
export interface EnvThemeInfo { id: string; name: string; base: 'light' | 'dark'; image?: string; error?: string }
export const api = {
  // agents
  agents: async () => list<Agent>(await req('GET', '/api/agents'), 'agents'),
  /** Raw newest text per Bot id (expanded sidebar previews); older servers and mock mode have none. */
  agentPreviews: async () => (isMock() ? {} : req<Record<string, string>>('GET', '/api/agents/previews')),
  /** Bots whose newest outcome is an error (agent id -> session id); older servers and mock mode have none. */
  failedChats: async () => (isMock() ? {} : req<Record<string, { sessionId: string; seq: number }>>('GET', '/api/agents/failed')),
  createAgent: (input: AgentInput) => req<Agent>('POST', '/api/agents', input),
  updateAgent: (id: string, input: AgentPatch) => req<Agent>('PATCH', `/api/agents/${encodeURIComponent(id)}`, input),
  /** This chat's own model and effort (owner-only to write); null clears a pick so the chat follows the Bot again. */
  chatPrefs: (id: string) => req<ChatPrefsView>('GET', `/api/agents/${encodeURIComponent(id)}/chatprefs`),
  setChatPrefs: (id: string, patch: { [K in keyof ChatPrefs]: ChatPrefs[K] | null }) => req<ChatPrefsView>('PUT', `/api/agents/${encodeURIComponent(id)}/chatprefs`, patch),
  /** New-Bot step 1: name, role, look and a duplicate check from a one-line description. */
  botidSuggest: (description: string) => req<BotIdSuggestion>('POST', '/api/botid/suggest', { description }),
  /** Add a job to an existing Bot's instructions. */
  /** Regenerate a Bot's avatar parts (server asks a cheap model; falls back to rules). */
  regenAvatar: (id: string) => req<Agent>('POST', `/api/botid/avatar/${encodeURIComponent(id)}`),
  /** Dress a Bot from an archetype preset (omit `archetype` to use the detected one). */
  applyArchetype: (id: string, archetype?: string) => req<Agent>('POST', `/api/botid/avatar/${encodeURIComponent(id)}?mode=archetype${archetype ? `&archetype=${encodeURIComponent(archetype)}` : ''}`),
  botidAppend: (agentId: string, text: string) => req<Agent>('POST', '/api/botid/append', { agentId, text }),
  deleteAgent: (id: string) => req<void>('DELETE', `/api/agents/${encodeURIComponent(id)}`),
  freshSession: (id: string) => req<unknown>('POST', `/api/agents/${encodeURIComponent(id)}/fresh`),
  threadTags: (id: string, sid: string, tags: string[]) => req<import('@tabs/protocol').ThreadInfo>('POST', `/api/agents/${encodeURIComponent(id)}/threads/${encodeURIComponent(sid)}/tags`, { tags }),
  threads: (id: string) => req<import('@tabs/protocol').ThreadInfo[]>('GET', `/api/agents/${encodeURIComponent(id)}/threads`),
  context: (id: string) => req<ContextResponse>('GET', `/api/agents/${encodeURIComponent(id)}/context`),
  systemPrompt: (id: string) => req<SystemPromptResponse>('GET', `/api/agents/${encodeURIComponent(id)}/context/system`),
  contextBlock: (id: string, blockId: string) => req<ContextBlock>('GET', `/api/agents/${encodeURIComponent(id)}/context/blocks/${encodeURIComponent(blockId)}`),
  ctxPanel: (id: string) => req<CtxPanelResponse>('GET', `/api/agents/${encodeURIComponent(id)}/ctxpanel`),
  setChatScope: (id: string, patch: Record<string, unknown>) => req<CtxPanelResponse>('PUT', `/api/agents/${encodeURIComponent(id)}/ctxpanel/scope`, patch),
  exactRequest: (id: string, full = false) => req<ExactRequest>('GET', `/api/agents/${encodeURIComponent(id)}/ctxpanel/request${full ? '?full=1' : ''}`),
  previewContext: (id: string, ctx: ContextOverride) => req<ContextResponse>('POST', `/api/agents/${encodeURIComponent(id)}/context/preview`, ctx),
  findInThread: (id: string, text: string, sessionId: string) =>
    req<{ matches: { entryId: string; seq: number }[] }>('GET', `/api/agents/${encodeURIComponent(id)}/transcript/find${q({ q: text, sessionId })}`),
  transcript: (id: string, before?: number, limit = 100, sessionId?: string) =>
    req<TranscriptResponse>('GET', `/api/agents/${encodeURIComponent(id)}/transcript${q({ before, limit, sessionId })}`),
  // chat
  sendPrompt: (agentId: string, text: string, images?: ImageInput[], attachments?: string[], viewing?: ViewingRef, mentions?: MentionChip[], queue?: boolean, replyTo?: string, messageId?: string, flags?: { now?: boolean; parallel?: boolean }) =>
    sendingOne(messageId ?? crypto.randomUUID(), (id) => req<SendPromptResponse>('POST', '/api/sendPrompt', {
      agentId, messageId: id, text, ...(images?.length ? { images } : {}), ...(attachments?.length ? { attachments } : {}), ...(viewing ? { viewing } : {}), ...(mentions?.length ? { mentions } : {}), ...(queue ? { queue } : {}), ...(flags?.now ? { now: true } : {}), ...(flags?.parallel ? { parallel: true } : {}), ...(replyTo ? { replyTo } : {}),
    })),
  /** ⌘/Ctrl+Enter on an empty box: everything waiting for the running turn goes in now. */
  sendNow: (agentId: string, sessionId?: string) => req<{ sent: number }>('POST', '/api/sendNow', { agentId, ...(sessionId ? { sessionId } : {}) }),
  /** `sessionId`: stop only that thread's run (Stop in a thread); omitted stops every thread of the Bot. */
  /** A message waiting behind the running turn: send it into that turn now, or keep it as Not sent. */
  queuedAction: (agentId: string, messageId: string, action: 'now' | 'cancel' | 'edit' | 'remove') => req<{ ok: true; text?: string }>('POST', `/api/queued/${encodeURIComponent(messageId)}`, { agentId, action }),
  interrupt: (agentId: string, messageId?: string, sessionId?: string) => req<InterruptResponse>('POST', '/api/interrupt', { agentId, ...(messageId ? { messageId } : {}), ...(sessionId ? { sessionId } : {}), ...(sending.size ? { pending: [...sending] } : {}) }),
  undo: (entryId: string) => req<{ ok: true; result: string }>('POST', `/api/undo/${encodeURIComponent(entryId)}`),
  react: (entryId: string, emoji: ReactionEmoji, on: boolean) => req<unknown>('POST', `/api/entries/${encodeURIComponent(entryId)}/reactions`, { emoji, on }),
  feedback: (entryId: string, vote: 'up' | 'down' | null, note?: string) => req<unknown>('POST', `/api/entries/${encodeURIComponent(entryId)}/feedback`, { vote, ...(note ? { note } : {}) }),
  resolveApproval: (approvalId: string, resolution: ApprovalResolution, actionHash: string, edits?: Record<string, unknown>) =>
    req<unknown>('POST', approvalPath(approvalId, 'resolve'), { resolution, actionHash, ...(edits && Object.keys(edits).length ? { edits } : {}) }),
  /** Steerable plan (plugins/steerplan): skip, edit, retry, add, remove and move steps, ask for a replan, pause at the next step boundary. */
  steerSkip: (agentId: string, sessionId: string, id: string, skip: boolean) => req<unknown>('POST', '/api/steerplan/skip', { agentId, sessionId, id, skip }),
  steerEdit: (agentId: string, sessionId: string, id: string, text: string) => req<unknown>('POST', '/api/steerplan/edit', { agentId, sessionId, id, text }),
  steerRetry: (agentId: string, sessionId: string, id: string, o: { text?: string; confirm?: boolean } = {}) => req<{ ok: true; confirm?: string }>('POST', '/api/steerplan/retry', { agentId, sessionId, id, ...o }),
  steerAdd: (agentId: string, sessionId: string, text: string, after?: string, chain?: boolean) => req<unknown>('POST', '/api/steerplan/add', { agentId, sessionId, text, ...(after ? { after } : {}), ...(chain !== undefined ? { chain } : {}) }),
  steerRemove: (agentId: string, sessionId: string, id: string) => req<unknown>('POST', '/api/steerplan/remove', { agentId, sessionId, id }),
  steerMove: (agentId: string, sessionId: string, id: string, dir: 'up' | 'down') => req<unknown>('POST', '/api/steerplan/move', { agentId, sessionId, id, dir }),
  steerReplan: (agentId: string, sessionId: string, text?: string) => req<unknown>('POST', '/api/steerplan/replan', { agentId, sessionId, ...(text ? { text } : {}) }),
  steerReplanAnswer: (agentId: string, sessionId: string, accept: boolean) => req<unknown>('POST', '/api/steerplan/replan/answer', { agentId, sessionId, accept }),
  steerPause: (agentId: string, sessionId: string, paused: boolean) => req<unknown>('POST', '/api/steerplan/pause', { agentId, sessionId, paused }),
  chatRules: (agentId: string) => req<ChatRule[]>('GET', `/api/agents/${encodeURIComponent(agentId)}/chat-rules`),
  revokeChatRule: (agentId: string, id: string) => req<{ ok: true }>('DELETE', `/api/agents/${encodeURIComponent(agentId)}/chat-rules/${encodeURIComponent(id)}`),
  /** Fire-and-forget; at most once per 60 s per agent; never throws. */
  prewarm: (agentId: string): void => {
    const now = Date.now()
    if (now - (lastPrewarm.get(agentId) ?? 0) < PREWARM_MIN_GAP_MS) return
    lastPrewarm.set(agentId, now)
    void req('POST', `/api/agents/${encodeURIComponent(agentId)}/prewarm`).catch(() => {})
  },
  pendingApprovals: () => req<PendingApproval[]>('GET', '/api/approvals'),
  denyAllApprovals: () => req<{ denied: number }>('POST', '/api/approvals/deny-all'),
  makeRule: (approvalId: string, actionHash: string) => req<{ rule?: string }>('POST', approvalPath(approvalId, 'rule'), { actionHash }),
  // audit / usage / safety
  audit: async (opts: { agentId?: string; limit?: number; before?: number | string } = {}) =>
    list<AuditEvent>(await req('GET', `/api/audit${q(opts)}`), 'events'),
  loopLog: async (n = 400) => (await req<{ lines: string[] }>('GET', `/api/loop-log${q({ n })}`)).lines ?? [],
  recentErrors: async () => (await req<{ errors: { ts: string; source?: string; scope: string; msg: string; botId?: string; stack?: string }[] }>('GET', '/api/errors')).errors ?? [],
  healthSummary: () => req<HealthSummary>('GET', '/api/health/summary'),
  hostPressure: () => req<HostPressure>('GET', '/api/health/pressure'),
  forceStopSession: (sessionId: string) => req<{ ok: true; killed: number }>('POST', '/api/health/pressure/force-stop', { sessionId }),
  /** A client showing these coding sessions renews their background-work lease. */
  healthLease: (scopes: string[]) => req<{ ok: true }>('POST', '/api/health/lease', { scopes }),
  healthDiagnostics: (window: number) => req<Diagnostics>('GET', `/api/health/diagnostics?window=${window}`),
  healthResources: (window: number) => req<Resources>('GET', `/api/health/resources?window=${window}`),
  healthResourcesRetry: () => req<{ health: Resources['health'] }>('POST', '/api/health/resources/retry'),
  healthOtlp: () => req<OtlpInfo>('GET', '/api/health/otlp'),
  healthOtlpCheck: (signal: Signal, url: string) => req<OtlpCheck>('POST', '/api/health/otlp/check', { signal, url }),
  signalProcess: (pid: number, signal: 'SIGINT' | 'SIGKILL') => req<{ ok: true }>('POST', '/api/health/processes/signal', { pid, signal }),
  /** Fire and forget; the server only counts it. */
  reportReconnects: (count: number) => req('POST', '/api/health/events', { type: 'reconnect', count }),
  reportError: (e: { source: 'renderer'; msg: string; stack?: string; botId?: string }) => req('POST', '/api/errors', e),
  search: async (query: string, semantic?: boolean) => (await req<{ hits: SearchHit[] }>('GET', `/api/search${q({ q: query, ...(semantic ? { semantic: 1 } : {}) })}`)).hits ?? [],
  usage: async (days = 7): Promise<UsageResponse> => {
    const u = await req<Partial<UsageResponse> | undefined>('GET', `/api/usage${q({ days })}`)
    return {
      rows: u?.rows ?? [],
      today: { total: u?.today?.total ?? 0, perBot: u?.today?.perBot ?? {} },
      breakdown: u?.breakdown,
    }
  },
  dbStorage: () => req<{ bytes: number; walBytes: number; reclaimableBytes: number; suggested: boolean; freeDiskBytes: number }>('GET', '/api/tabscli/db'),
  providerUpdates: (refresh = false) => req<ProviderUpdateState>('GET', `/api/provider-updates${refresh ? '?refresh=1' : ''}`),
  providerUpdateRun: (id: string, op: 'install' | 'update') => req<ProviderUpdateState>('POST', `/api/provider-updates/${encodeURIComponent(id)}/${op}`, {}),
  providerUpdateAll: () => req<ProviderUpdateState>('POST', '/api/provider-updates/update-all', {}),
  /** Other agents found on this Mac (Gemini, OpenCode, Kiro, Pi and the rest of the Other agents presets). */
  detectedAgents: () => req<{ agents: { id: string; name: string; command: string; path: string }[] }>('GET', '/api/provider-updates/detected'),
  removeAgyRuntime: () => req<{ ok: true }>('DELETE', '/api/provider-updates/antigravity/runtime'),
  importScan: () => req<{ projects: { path: string; label: string; repository?: string; conversations: number; lastUsedAt: number; preselected: boolean }[] }>('GET', '/api/claude-code/repos/import-scan'),
  importProjects: (paths: string[], conversations?: boolean) => req<ImportResult>('POST', '/api/claude-code/repos/import', { paths, ...(conversations ? { conversations } : {}) }),
  providerUpdateCancel: () => req<ProviderUpdateState>('POST', '/api/provider-updates/cancel', {}),
  dbReclaim: () => req<{ reclaimedBytes: number }>('POST', '/api/tabscli/db/reclaim', {}),
  usageRange: (range: UsageRange, granularity: 'hour' | 'day' = 'day') => req<UsageRangeResponse>('GET', `/api/usage/range${q({ range, granularity })}`),
  secretProviders: () => req<{ providers: SecretProviderView[] }>('GET', '/api/secrets/providers'),
  secretProviderAdd: (b: SecretProviderBody) => req<{ providers: SecretProviderView[] }>('POST', '/api/secrets/providers', b),
  secretProviderRemove: (id: string) => req<{ providers: SecretProviderView[] }>('DELETE', `/api/secrets/providers/${encodeURIComponent(id)}`),
  secretCheck: (b: { provider: string; ref: string }) => req<SecretCheckResult>('POST', '/api/secrets/check', b),
  usageSources: () => req<UsageSourcesResponse>('GET', '/api/usage/sources'),
  usageSourceAdd: (b: { kind: 'http' | 'cliproxy'; label?: string; url: string; key?: string; profile?: string | null }) => req<UsageSourcesResponse>('POST', '/api/usage/sources', b),
  usageSourceTest: (b: { kind: 'http' | 'cliproxy'; url: string; key?: string }) => req<{ ok: boolean; accounts?: number; unreadProviders?: string[]; error?: string }>('POST', '/api/usage/sources/test', b),
  usageSourceEdit: (id: string, b: { label?: string; profile?: string | null; key?: string | null }) => req<UsageSourcesResponse>('PATCH', `/api/usage/sources/${encodeURIComponent(id)}`, b),
  usageSourceRemove: (id: string) => req<UsageSourcesResponse>('DELETE', `/api/usage/sources/${encodeURIComponent(id)}`),
  usageReset: (b: UsageResetRequest) => req<UsageResetResult>('POST', '/api/usage/reset', b),
  usageLimits: (refresh = false) => req<UsageLimitsResponse>('GET', `/api/usage/limits${refresh ? '?refresh=1' : ''}`),
  stopAll: async (): Promise<void> => {
    if (window.desktop.stopAll) await window.desktop.stopAll()
    else await req('POST', '/api/stop-all')
  },
  resume: async (): Promise<void> => {
    if (window.desktop.resume) await window.desktop.resume()
    else await req('POST', '/api/resume')
  },
  /** E29: un-pause exactly the routines Stop all paused (the server tags them). */
  resumeHaltPaused: async (): Promise<void> => { await req('POST', '/api/resume', { resumeHaltPaused: true }) },
  // tasks / routines / memories
  tasks: async (agentId?: string) => list<Task>(await req('GET', `/api/tasks${q({ agentId })}`), 'tasks'),
  /** `chat`: the chat it is stopped from; the server then refuses work of another one. */
  cancelTask: (id: string, chat?: { agentId: string; sessionId?: string }) => req<unknown>('POST', `/api/tasks/${encodeURIComponent(id)}/cancel${q({ ...chat })}`),
  retryTask: (id: string) => req<unknown>('POST', `/api/tasks/${encodeURIComponent(id)}/retry`),
  taskLog: (id: string) => (isMock() ? Promise.resolve({ tail: '' }) : req<{ tail: string }>('GET', `/api/tasks/${encodeURIComponent(id)}/log`)),
  routines: async (agentId?: string) => list<Routine>(await req('GET', `/api/routines${q({ agentId })}`), 'routines'),
  setRoutinePaused: (id: string, paused: boolean) => req<Routine>('PATCH', `/api/routines/${encodeURIComponent(id)}`, { paused }),
  deleteRoutine: (id: string) => req<{ ok: true; undo?: string }>('DELETE', `/api/routines/${encodeURIComponent(id)}`),
  restoreRoutine: (token: string) => req<Routine>('POST', '/api/routines/restore', { token }),
  runRoutine: (id: string) => req<unknown>('POST', `/api/routines/${encodeURIComponent(id)}/run`),
  routineRuns: (id: string) => req<RoutineRun[]>('GET', `/api/routines/${encodeURIComponent(id)}/runs`),
  routineUsed: (id: string) => req<RoutineUsed>('GET', `/api/routines/${encodeURIComponent(id)}/usage`),
  createRoutine: (b: { code?: Routine['code']; gate?: string; agentId: string; name: string; prompt?: string; reminder?: string; trigger: RoutineTrigger; until?: boolean }) => req<Routine>('POST', '/api/routines', b),
  updateRoutine: (id: string, b: { /** null clears. */ code?: Routine['code'] | null; gate?: string | null; name?: string; reminder?: string; prompt?: string; cron?: string; /** A one-time routine's new time (epoch ms). */ at?: number }) => req<Routine>('PATCH', `/api/routines/${encodeURIComponent(id)}`, b),
  /** The secret path of a webhook routine ("/hooks/<id>?k=…"); prefix it with the server address. */
  routineWebhook: (id: string) => req<{ path: string }>('GET', `/api/routines/${encodeURIComponent(id)}/webhook`),
  routineHook: (id: string) => req<HookCfg>('GET', `/api/routines/${encodeURIComponent(id)}/webhook/config`),
  saveRoutineHook: (id: string, b: Omit<HookCfg, 'hmac'> & { hmacSecret?: string }) => req<HookCfg>('PUT', `/api/routines/${encodeURIComponent(id)}/webhook/config`, b),
  routineDeliveries: (id: string) => req<HookDelivery[]>('GET', `/api/routines/${encodeURIComponent(id)}/webhook/deliveries`),
  regenerateWebhook: (id: string) => req<{ path: string }>('POST', `/api/routines/${encodeURIComponent(id)}/webhook/regenerate`),
  plugins: (agentId?: string) => req<PluginInfo[]>('GET', `/api/plugins${q({ agentId })}`),
  quietHours: () => req<QuietHours>('GET', '/api/apps/notify/quiet'),
  saveQuietHours: (q: QuietHours) => req<QuietHours>('PUT', '/api/apps/notify/quiet', q),
  notifyConfig: () => req<NotifyView>('GET', '/api/apps/notify'),
  saveNotify: (b: { topic?: string; server?: string }) => req<NotifyView & { generatedTopic?: string; link?: string }>('PUT', '/api/apps/notify', b),
  removeNotify: () => req<unknown>('DELETE', '/api/apps/notify'),
  testNotify: () => req<{ ok: boolean; result: string }>('POST', '/api/apps/notify/test'),
  memories: async (agentId?: string, scope?: 'owner') => list<MemoryLine>(await req('GET', `/api/memories${q({ agentId, scope })}`), 'memories'),
  /** Same list. The raw body, so a later run can add `tree` / `nodes` without a second route. */
  /** The summaries over a scope's lines: `{tree: [{lo, hi, text}]}`. */
  memoryTree: async (agentId?: string, scope?: 'owner') => req<unknown>('GET', `/api/memories/tree${q({ agentId, scope })}`),
  memoryBody: async (agentId?: string, scope?: 'owner') => req<unknown>('GET', `/api/memories${q({ agentId, scope })}`),
  remember: (agentId: string, text: string, shared?: boolean) => req<unknown>('POST', '/api/memories', { agentId, text, shared }),
  deleteMemory: (id: string) => req<{ ok: true; undo?: string }>('DELETE', `/api/memories/${encodeURIComponent(id)}`),
  restoreMemory: (token: string) => req<unknown>('POST', '/api/memories/restore', { token }),
  updateMemory: (id: string, text: string) => req<void>('PATCH', `/api/memories/${encodeURIComponent(id)}`, { text }),
  // library
  library: (p: { kind?: string; agentId?: string; author?: string; q?: string; limit?: number; offset?: number; category?: string; deleted?: boolean }) => req<LibraryPage>('GET', `/api/library${q({ ...p, deleted: p.deleted ? 1 : undefined })}`),
  saveToLibrary: (b: { agentId: string; text: string; format: 'md' | 'code' | 'csv'; lang?: string; name?: string }) => req<BotFile>('POST', '/api/library/save', b),
  libraryAutoSave: () => req<{ autoSave: boolean }>('GET', '/api/library/settings'),
  setLibraryAutoSave: (autoSave: boolean) => req<{ autoSave: boolean }>('PUT', '/api/library/settings', { autoSave }),
  documents: async () => list<LibraryDocument>(await req('GET', '/api/documents'), 'documents'),
  guide: () => req<LibraryDocument>('GET', '/api/guide'),
  document: (id: string) => req<LibraryDocument>('GET', `/api/documents/${encodeURIComponent(id)}`),
  deleteDocument: (id: string) => req<void>('DELETE', `/api/documents/${encodeURIComponent(id)}`),
  // canvases
  canvases: async (agentId?: string) => list<Omit<Canvas, 'html'>>(await req('GET', `/api/canvases${q({ agentId })}`), 'canvases'),
  canvas: (id: string) => req<Canvas>('GET', `/api/canvases/${encodeURIComponent(id)}`),
  transferCanvas: (id: string, agentId: string) => req<Omit<Canvas, 'html'>>('POST', `/api/canvases/${encodeURIComponent(id)}/transfer`, { agentId }),
  canvasVersions: async (id: string) => list<Pick<CanvasVersion, 'version' | 'createdAt' | 'author' | 'title'> & { by?: string }>(await req('GET', `/api/canvases/${encodeURIComponent(id)}/versions`), 'versions'),
  canvasVersion: (id: string, v: number) => req<{ version: number; html: string; title: string; format?: string; js?: string }>('GET', `/api/canvases/${encodeURIComponent(id)}/versions/${v}`),
  canvasState: (id: string) => req<{ state: Record<string, unknown> }>('GET', `/api/canvases/${encodeURIComponent(id)}/state`),
  putCanvasState: (id: string, state: Record<string, unknown>) => req<unknown>('PUT', `/api/canvases/${encodeURIComponent(id)}/state`, { state }),
  exportCanvasPdf: (id: string) => req<{ id: string; name: string; version: number; agentId: string; pages?: number }>('POST', `/api/canvases/${encodeURIComponent(id)}/export-pdf`),
  restoreCanvas: (id: string, version: number) => req<unknown>('POST', `/api/canvases/${encodeURIComponent(id)}/restore`, { version }),
  deleteCanvas: (id: string) => req<void>('DELETE', `/api/canvases/${encodeURIComponent(id)}`),
  pinCanvas: (id: string, pinned: boolean) => req<unknown>('POST', `/api/canvases/${encodeURIComponent(id)}/pin`, { pinned }),
  /** Keep a canvas updated: a routine on this cron asks its Bot to refresh it. */
  keepCanvasUpdated: (id: string, cron: string) => req<unknown>('PUT', `/api/canvases/${encodeURIComponent(id)}/refresh`, { cron }),
  stopCanvasUpdates: (id: string) => req<unknown>('DELETE', `/api/canvases/${encodeURIComponent(id)}/refresh`),
  // generative UI (the `genui` plugin)
  genuis: (agentId?: string) => req<GenUiMeta[]>('GET', `/api/genui${q({ agentId })}`),
  genui: (id: string) => req<GenUiItem>('GET', `/api/genui/${encodeURIComponent(id)}`),
  genuiState: (id: string) => req<{ state: Record<string, unknown>; answered?: string }>('GET', `/api/genui/${encodeURIComponent(id)}/state`),
  saveGenuiState: (id: string, state: Record<string, unknown>) => req<{ state: Record<string, unknown> }>('PUT', `/api/genui/${encodeURIComponent(id)}/state`, { state }),
  sendGenui: (id: string, label: string, state?: Record<string, unknown>) => req<{ ok: true }>('POST', `/api/genui/${encodeURIComponent(id)}/send`, { label, ...(state ? { state } : {}) }),
  genuiVersions: (id: string) => req<{ version: number; createdAt: number; author: string; title: string }[]>('GET', `/api/genui/${encodeURIComponent(id)}/versions`),
  genuiVersion: (id: string, v: number) => req<{ version: number; spec: string; title: string }>('GET', `/api/genui/${encodeURIComponent(id)}/versions/${v}`),
  restoreGenui: (id: string, version: number) => req<unknown>('POST', `/api/genui/${encodeURIComponent(id)}/restore`, { version }),
  deleteGenui: (id: string) => req<void>('DELETE', `/api/genui/${encodeURIComponent(id)}`),
  // onboarding
  onboarding: () => req<OnboardingStatus>('GET', '/api/onboarding'),
  onboardingProgress: (p: { step?: OnboardingStep; skipped?: OnboardingStep[] }) => req<OnboardingStatus>('POST', '/api/onboarding/progress', p),
  resetOnboarding: () => req<OnboardingStatus>('POST', '/api/onboarding/reset'),
  onboardingTemplate: (id: string) => req<Agent>('POST', '/api/onboarding/template', { id }),
  /** Several starters at once; each Bot reports ok or its own error. */
  onboardingTemplates: (ids: string[]) => req<{ results: { id: string; ok: boolean; agent?: Agent; error?: string }[] }>('POST', '/api/onboarding/templates', { ids }),
  completeOnboarding: () => req<unknown>('POST', '/api/onboarding/complete'),
  completePhone: () => req<{ phoneDone: boolean }>('POST', '/api/onboarding/phone'),
  bind: () => req<BindStatus>('GET', '/api/bind'),
  /** `told`: the page says that the owner's own computers then pair by themselves. Without it the server waits until the owner knows. */
  setBind: (host: string | null, told = false) => req<BindStatus>('PUT', '/api/bind', { host, ...(told && { told }) }),
  startOnboarding: (resume = false) => req<{ done: boolean; agentId: string; entryId: string | null; step: string; paused: boolean }>('POST', '/api/onboarding/start', { resume }),
  // apps
  apps: () => req<AppRow[]>('GET', '/api/apps'),
  imessagePermissions: () => (isMock() ? Promise.resolve(mockImsgPermissions()) : req<ImsgPermissions>('GET', '/api/apps/imessage/permissions')),
  imessageCheck: () => (isMock() ? Promise.resolve(mockImsgPermissions()) : req<ImsgPermissions>('POST', '/api/apps/imessage/check')),
  imessageRecipients: () => (isMock() ? Promise.resolve(mockImsgRecipients) : req<ImsgRecipient[]>('GET', '/api/apps/imessage/recipients')),
  addImessageRecipient: (b: { handle: string; label: string }) => req<ImsgRecipient>('POST', '/api/apps/imessage/recipients', b),
  updateImessageRecipient: (id: string, b: { withoutAsking: boolean }) => req<ImsgRecipient>('PUT', `/api/apps/imessage/recipients/${encodeURIComponent(id)}`, b),
  deleteImessageRecipient: (id: string) => req<unknown>('DELETE', `/api/apps/imessage/recipients/${encodeURIComponent(id)}`),
  imessageContacts: (query: string) => (isMock() ? Promise.resolve({ people: mockImsgPeople }) : req<{ people: ImsgPerson[] }>('GET', `/api/apps/imessage/contacts${q({ q: query })}`)),
  vault: () => req<SecretRow[]>('GET', '/api/vault'),
  vaultTools: () => req<VaultTool[]>('GET', '/api/vault/tools'),
  vaultLog: (limit = 50) => req<LogRow[]>('GET', `/api/vault/log?limit=${limit}`),
  vaultOp: () => req<{ installed: boolean }>('GET', '/api/vault/op'),
  saveSecret: (b: SecretBody) => req<SecretRow>('POST', '/api/vault', b),
  updateSecret: (id: string, b: Partial<SecretBody>) => req<SecretRow>('PATCH', `/api/vault/${encodeURIComponent(id)}`, b),
  deleteSecret: (id: string) => req<unknown>('DELETE', `/api/vault/${encodeURIComponent(id)}`),
  /** The owner's typed value for a Bot-initiated save; resolves the approval. */
  answerVaultRequest: (approvalId: string, b: { value?: string; fields?: Record<string, string>; tools?: string[]; sites?: string[]; note?: string }) => req<SecretRow>('POST', `/api/vault/requests/${encodeURIComponent(approvalId)}`, b),
  setAppAgent: (id: string, agentId: string, enabled: boolean) => req<unknown>('PUT', `/api/apps/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}`, { enabled }),
  setToolPolicy: (id: string, tool: string, policy: ToolPolicy) => req<unknown>('PUT', `/api/apps/${encodeURIComponent(id)}/tools/${encodeURIComponent(tool)}`, { policy }),
  connectApp: (id: string, body: Record<string, unknown>) => req<ConnectStep>('POST', `/api/apps/${encodeURIComponent(id)}/connect`, body),
  disconnectApp: (id: string) => req<unknown>('POST', `/api/apps/${encodeURIComponent(id)}/disconnect`),
  googleClient: () => req<GoogleClientInfo>('GET', '/api/apps/google/client'),
  setGoogleClient: (body: { clientId: string; clientSecret: string }) => req<GoogleClientInfo>('PUT', '/api/apps/google/client', body),
  removeGoogleClient: () => req<GoogleClientInfo>('DELETE', '/api/apps/google/client'),
  googleAccounts: () => req<GoogleAccount[]>('GET', '/api/apps/google/accounts'),
  patchGoogleAccount: (id: string, body: { label?: string | null; color?: string; holdSeconds?: number; perms?: Partial<GooglePerms> }) => req<GoogleAccount>('PATCH', `/api/apps/google/accounts/${encodeURIComponent(id)}`, body),
  setGoogleAccountBots: (id: string, bots: string[]) => req<{ bots: string[] }>('PUT', `/api/apps/google/accounts/${encodeURIComponent(id)}/bots`, { bots }),
  googleCalendars: (id: string) => req<GoogleCalendar[]>('GET', `/api/apps/google/accounts/${encodeURIComponent(id)}/calendars`),
  setGoogleCalendar: (id: string, calendarId: string, included: boolean | null) => req<unknown>('PUT', `/api/apps/google/accounts/${encodeURIComponent(id)}/calendars`, { calendarId, included }),
  removeGoogleAccount: (id: string) => req<unknown>('DELETE', `/api/apps/google/accounts/${encodeURIComponent(id)}`),
  googleBot: (agentId: string) => req<GoogleBotPrefs>('GET', `/api/apps/google/bots/${encodeURIComponent(agentId)}`),
  setGoogleBot: (agentId: string, body: GoogleBotPrefs) => req<GoogleBotPrefs>('PUT', `/api/apps/google/bots/${encodeURIComponent(agentId)}`, body),
  /** `GET /api/apps/mcp/client-metadata` (owner only): the JSON to publish at the OAuth client metadata URL setting; `url` is null while the setting is empty. */
  mcpClientMetadata: () => req<{ url: string | null; document?: Record<string, unknown>; unverified?: boolean }>('GET', '/api/apps/mcp/client-metadata'),
  connectLocal: (body: Record<string, unknown>) => req<McpLocalReview | { step: 'done'; id: string }>('POST', '/api/apps/mcp/local', body),
  mcpRestart: (id: string) => req<{ status: McpStdioInfo['status']; error?: string }>('POST', `/api/apps/mcp/servers/${encodeURIComponent(id.replace(/^mcp:/, ''))}/restart`),
  mcpLog: (id: string) => req<{ log: string }>('GET', `/api/apps/mcp/servers/${encodeURIComponent(id.replace(/^mcp:/, ''))}/log`),
  mcpServer: (id: string) => req<McpServerInfo>('GET', `/api/apps/mcp/servers/${encodeURIComponent(id.replace(/^mcp:/, ''))}`),
  widgetAction: (entryId: string, action: string, input?: Record<string, unknown>) => req<WidgetActionResponse>('POST', `/api/widgets/${encodeURIComponent(entryId)}/action`, { action, input }),
  sendNowOutbox: (pluginId: string, id: string) => req<{ status: 'sent' | 'failed'; url?: string; error?: string }>('POST', `/api/apps/${encodeURIComponent(pluginId)}/outbox/${encodeURIComponent(id)}/send-now`),
  /** Take a held send back for editing (cancels it, posts a draft card). */
  editOutbox: (pluginId: string, id: string) => req<{ to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; threadId?: string; draftId?: string; entryId?: string }>('POST', `/api/apps/${encodeURIComponent(pluginId)}/outbox/${encodeURIComponent(id)}/edit`),
  cancelOutbox: (pluginId: string, id: string) => req<unknown>('POST', `/api/apps/${encodeURIComponent(pluginId)}/outbox/${encodeURIComponent(id)}/cancel`),
  // plugin manager (Settings > Apps)
  capabilities: () => req<CapabilitySlot[]>('GET', '/api/capabilities'),
  retrievalStatus: () => req<{ provider?: 'local' | 'fireworks' | 'openai' | 'keyword'; engine?: string; llama?: { path: string; version: string }; download?: { received: number; total: number | null }; error?: string }>('GET', '/api/retrieval/status'),
  setCapability: (slot: SlotId, provider: string | 'auto' | null, agentId?: string) => req<CapabilitySlot>('PUT', `/api/capabilities/${slot}`, { provider, ...(agentId ? { agentId } : {}) }),
  exportMemories: (agentId?: string, scope?: string) => req<string>('GET', `/api/memories/export${q({ agentId, scope })}`, undefined, undefined, true),
  importMemories: (text: string) => req<{ imported: number; skipped?: number }>('POST', '/api/memories/import', undefined, { type: 'text/plain', data: text }),
  previewMemoryImport: (agentId: string, text: string, shared: boolean, from: number) => req<MemoryImportPreview>('POST', '/api/memories/import/preview', { agentId, text, shared, from }),
  recommended: () => req<RecommendedResponse>('GET', '/api/recommended'),
  dismissRecommended: (id: string) => req<RecommendedResponse>('POST', '/api/recommended/dismiss', { id }),
  restoreRecommended: () => req<RecommendedResponse>('POST', '/api/recommended/restore'),
  managePlugins: () => req<AppRow[]>('GET', '/api/plugins/manage'),
  integrations: () => req<IntegrationsResponse>('GET', '/api/integrations'),
  integrationManifest: (id: string) => req<{ manifest: unknown; consoleUrl: string; redirectUrls: string[] }>('GET', `/api/integrations/${encodeURIComponent(id)}/manifest`),
  integrationRetry: (id: string) => req<{ ok: boolean; state: string; reachable: boolean; reachClass?: string }>('POST', `/api/integrations/${encodeURIComponent(id)}/retry`),
  integrationDisconnect: (id: string) => req<{ ok: boolean; revoked: boolean; why?: string; wording: 'revoked' | 'removed'; docs?: string }>('POST', `/api/integrations/${encodeURIComponent(id)}/disconnect`, { confirm: true }),
  setPluginEnabled: async (id: string, enabled: boolean) => {
    const r = await req<unknown>('PUT', `/api/plugins/${encodeURIComponent(id)}/enabled`, { enabled })
    emit('plugins:changed', { id, enabled })
    return r
  },
  stagePackage: (body: { url?: string; catalogId?: string; expectedSha256?: string; files?: Record<string, string>; name?: string }) => req<StageResponse>('POST', '/api/pkgs/stage', body),
  stageZip: (data: Uint8Array, name: string) => req<StageResponse>('POST', `/api/pkgs/stage${q({ name })}`, undefined, { type: 'application/zip', data: data as BodyInit }),
  installStaged: (token: string, sha256: string) => req<AppRow>('POST', `/api/pkgs/stage/${token}/install`, { sha256 }),
  cancelStaged: (token: string) => req<unknown>('DELETE', `/api/pkgs/stage/${token}`),
  checkPackage: (id: string) => req<StageResponse>('POST', `/api/pkgs/${encodeURIComponent(id)}/check`),
  packageDetail: (id: string) => req<PackageInfo & { version: string; preview: PackagePreview | null }>('GET', `/api/pkgs/${encodeURIComponent(id)}`),
  removePackage: (id: string) => req<unknown>('DELETE', `/api/pkgs/${encodeURIComponent(id)}`),
  catalogRepo: () => req<{ repo: string }>('GET', '/api/pkgs/catalog'),
  setCatalogRepo: (repo: string) => req<{ repo: string }>('PUT', '/api/pkgs/catalog', { repo }),
  catalogEntries: (refresh = false) => req<CatalogResponse>('GET', `/api/pkgs/catalog/entries${refresh ? '?refresh=1' : ''}`),
  // skills / suggestions
  skills: async () => list<Skill>(await req('GET', '/api/skills'), 'skills'),
  skill: (name: string) => req<SkillDetail>('GET', `/api/skills/${encodeURIComponent(name)}`),
  installSkill: (path: string) => req<Skill>('POST', '/api/skills/install', { path }),
  claudeSkills: async () => list<SkillCandidate>(await req('GET', '/api/skills/import-claude'), 'candidates'),
  importClaudeSkills: (names: string[]) => req<{ installed: Skill[] }>('POST', '/api/skills/import-claude', { names }),
  acceptSkillChanges: (name: string) => req<Skill>('POST', `/api/skills/${encodeURIComponent(name)}/accept-changes`),
  removeSkill: (name: string) => req<unknown>('DELETE', `/api/skills/${encodeURIComponent(name)}`),
  acceptSuggestion: (id: string) => req<Suggestion>('POST', `/api/suggestions/${encodeURIComponent(id)}/accept`),
  dismissSuggestion: (id: string) => req<Suggestion>('POST', `/api/suggestions/${encodeURIComponent(id)}/dismiss`),
  // files
  files: async (agentId?: string) => list<Omit<BotFile, 'text'> & { size: number }>(await req('GET', `/api/files${q({ agentId })}`), 'files'),
  file: (id: string) => (isMock() && mockFiles[id] ? Promise.resolve(mockFiles[id] as BotFile) : req<BotFile>('GET', `/api/files/${encodeURIComponent(id)}`)),
  /** `agentId` is a crew id when ownerKind is 'crew'. */
  uploadFile: (agentId: string, file: File, ownerKind?: 'crew', folder?: string, onProgress?: (fraction: number) => void) => upload<Omit<BotFile, 'text'> & { size: number }>('/api/files/upload', agentId, file, onProgress, ownerKind, folder),
  fileTree: (agentId: string, ownerKind?: 'crew') => req<FileTree>('GET', `/api/files/tree${q({ agentId, ownerKind })}`),
  moveFile: (agentId: string, id: string, to: string, ownerKind?: 'crew') => req<Omit<BotFile, 'text'>>('POST', '/api/files/move', { agentId, id, to, ownerKind }),
  /** Move a file onto another Bot or crew. `to` is the destination folder ('' = top). */
  transferFile: (id: string, agentId: string, ownerKind: 'crew' | undefined, to: string) => req<Omit<BotFile, 'text'>>('POST', '/api/files/transfer', { id, agentId, ...(ownerKind ? { ownerKind } : {}), to }),
  /** A new text file (a note) in the Bot's or crew's files. `path` may include folders. */
  createFile: (agentId: string, path: string, text: string, ownerKind?: 'crew') => req<Omit<BotFile, 'text'>>('POST', '/api/files', { agentId, path, text, ownerKind }),
  renameFolder: (agentId: string, from: string, name: string, ownerKind?: 'crew') => req<{ path: string }>('POST', '/api/files/folder/rename', { agentId, from, name, ownerKind }),
  makeFolder: (agentId: string, path: string, ownerKind?: 'crew') => req<{ path: string }>('POST', '/api/files/folder', { agentId, path, ownerKind }),
  deleteFolder: (agentId: string, path: string, ownerKind?: 'crew') => req<{ removed: number; ids: string[] }>('DELETE', `/api/files/folder${q({ agentId, path, ownerKind })}`),
  trash: async (agentId: string, ownerKind?: 'crew') => list<TrashItem>(await req('GET', `/api/files/trash${q({ agentId, ownerKind })}`), 'items'),
  restoreTrash: (agentId: string, tid: string, ownerKind?: 'crew') => req<Omit<BotFile, 'text'>>('POST', '/api/files/trash/restore', { agentId, tid, ownerKind }),
  emptyTrash: (agentId: string, tid?: string, ownerKind?: 'crew') => req<{ removed: number }>('DELETE', `/api/files/trash${q({ agentId, tid, ownerKind })}`),
  fileLocation: (id: string) => req<{ dir: string; file?: string }>('GET', `/api/files/${encodeURIComponent(id)}/location`),
  filesRoot: (agentId: string, ownerKind?: 'crew') => req<{ dir: string }>('GET', `/api/files/root${q({ agentId, ownerKind })}`),
  uploadAttachment: (agentId: string, file: File, onProgress?: (fraction: number) => void, web?: WebPageRef) => (isMock() ? mockUpload(file, onProgress) : upload<AttachmentRef>('/api/attachments', agentId, file, onProgress, undefined, undefined, web)),
  deleteAttachment: (id: string) => (isMock() ? Promise.resolve() : req<void>('DELETE', `/api/attachments/${encodeURIComponent(id)}`)),
  attachment: (id: string) => (isMock() ? Promise.resolve(mockAttachment(id)) : req<AttachmentDetail>('GET', `/api/attachments/${encodeURIComponent(id)}`)),
  saveAttachment: (id: string) => req<Omit<BotFile, 'text'>>('POST', `/api/attachments/${encodeURIComponent(id)}/save`),
  /** `start`: transcribe it now, try again, or replace a finished transcript. */
  audioTranscript: (base: string, start = false) => req<AttachmentTranscript>(start ? 'POST' : 'GET', `${base}/transcript`),
  /** Server-side look inside an archive, SQLite file or EPUB (`base` is `/api/files/:id` or `/api/attachments/:id`). */
  inspect: <T,>(base: string, params: Record<string, string | number | undefined> = {}, password?: string) => (password === undefined ? req<T>('GET', `${base}/inspect${q(params)}`) : req<T>('POST', `${base}/inspect`, { ...params, password })),
  /** What password-protects the original (null = nothing). The password itself only ever goes in a POST body. */
  protection: (base: string) => req<{ protection: 'pdf' | 'zip' | 'office' | 'odf' | null }>('GET', `${base}/protection`),
  unlockText: (base: string, password: string) => req<{ text: string }>('POST', `${base}/unlock-text`, { password }),
  unlockBytes: async (base: string, password: string): Promise<ArrayBuffer> => (await rawOk(await rawFetch(`${base}/unlock`, jsonInit('POST', { password })))).arrayBuffer(),
  bytes,
  blob,
  thumb,
  slides: (path: string) => req<SlidesDoc>('GET', path),
  docxHtml: (path: string) => req<DocxDoc>('GET', path),
  grid: (path: string, sheet?: string) => (isMock() ? Promise.resolve(mockGrid(sheet)) : req<Grid>('GET', `${path}${q({ sheet })}`)),
  // Bot-to-Bot exchanges
  exchanges: (opts: { agentId?: string; crewId?: string; limit?: number } = {}) =>
    req<{ exchanges: BotExchange[]; muted: { from: string; to: string }[] }>('GET', `/api/exchanges${q(opts)}`),
  muteExchangePair: (from: string, to: string, muted: boolean) => req<{ muted: { from: string; to: string }[] }>('POST', '/api/exchanges/mute', { from, to, muted }),
  exchangeSession: (id: string) => req<{ exchange: BotExchange; lines: { role: 'user' | 'assistant' | 'tool'; text: string }[] }>('GET', `/api/exchanges/${encodeURIComponent(id)}/session`),
  // crews
  crews: () => req<CrewsState>('GET', '/api/crews'),
  createCrew: (input: Partial<Pick<Crew, 'name' | 'color' | 'instructions'>> & { memberIds?: string[] }) => req<Crew>('POST', '/api/crews', input),
  updateCrew: (id: string, patch: Partial<Pick<Crew, 'name' | 'color' | 'collapsed' | 'instructions' | 'memberIds'>>) => req<Crew>('PATCH', `/api/crews/${encodeURIComponent(id)}`, patch),
  /** Ungroup (default) moves the crew's files to the main Bot; `deleteFiles` deletes them with the crew. */
  deleteCrew: (id: string, deleteFiles = false) => req<{ ok: true; deletedFiles: number; movedFiles: number; movedTo?: { id: string; name: string } }>('DELETE', `/api/crews/${encodeURIComponent(id)}${deleteFiles ? '?files=delete' : ''}`),
  crewFloor: (id: string) => req<CrewFloor>('GET', `/api/crews/${encodeURIComponent(id)}/floor`),
  stopCrew: (id: string) => req<{ hadActiveRun: boolean }>('POST', `/api/crews/${encodeURIComponent(id)}/stop`),
  /** Archive pauses the Bot's active routines and returns exactly those; `false` resumes them. */
  archiveAgent: (id: string, archived: boolean) => req<{ routines: { id: string; name: string }[] }>('POST', `/api/agents/${encodeURIComponent(id)}/archive`, { archived }),
  mergeAgent: (id: string, into: string) => req<{ files: number; routines: number; memories: number }>('POST', `/api/agents/${encodeURIComponent(id)}/merge`, { into }),
  saveLayout: (layout: CrewLayout) => req<CrewsState>('PUT', '/api/crews/layout', layout),
  /** 409 = changed since baseVersion. */
  /** `draft`: rewrite the current text in place (no version); `commitFile` ends the editing session with one. */
  saveFile: (id: string, baseVersion: number, text: string, draft = false, baseRev?: number) => req<BotFile>('PUT', `/api/files/${encodeURIComponent(id)}`, { baseVersion, text, ...(draft ? { draft } : {}), ...(draft && baseRev !== undefined ? { baseRev } : {}) }),
  commitFile: (id: string) => req<BotFile>('POST', `/api/files/${encodeURIComponent(id)}/commit`, {}),
  /** Page is closing: fire-and-forget draft (if text is unsaved) and commit, kept alive past unload. */
  commitOnUnload: (id: string, pending?: { baseVersion: number; text: string; baseRev?: number }) => void getConnection().then((conn) => {
    const go = (method: string, path: string, body: unknown) => void fetch(conn.url + path, { method, keepalive: true, headers: { authorization: `Bearer ${conn.token}`, 'content-type': 'application/json', 'x-boathouse-client': window.desktop.environment.platform }, body: JSON.stringify(body) }).catch(() => {})
    if (pending) go('PUT', `/api/files/${encodeURIComponent(id)}`, { ...pending, draft: true })
    go('POST', `/api/files/${encodeURIComponent(id)}/commit`, {})
  }).catch(() => {}),
  fileVersions: async (id: string) => list<Pick<BotFileVersion, 'version' | 'createdAt' | 'author' | 'name' | 'label'> & { by?: string }>(await req('GET', `/api/files/${encodeURIComponent(id)}/versions`), 'versions'),
  /** What a thread's Bot cost so far (usage ledger rows of that session). */
  threadUsage: (sessionId: string) => req<import('./lib/workitem').ThreadUsage>('GET', `/api/usage/thread/${encodeURIComponent(sessionId)}`),
  /** Files a thread's Bot created or edited, each with its review state. */
  threadOutputs: (agentId: string, sessionId: string) => req<import('./lib/workitem').FileOutput[]>('GET', `/api/files/outputs${q({ agentId, sessionId })}`),
  /** One version's text (the Changes view's "before"). */
  fileVersion: (id: string, v: number) => req<{ version: number; text: string; name: string }>('GET', `/api/files/${encodeURIComponent(id)}/versions/${v}`),
  /** The version of a file the owner last marked Reviewed (0 = never), and marking one. */
  fileReviewed: (id: string) => req<{ version: number }>('GET', `/api/files/${encodeURIComponent(id)}/reviewed`),
  markFileReviewed: (id: string, version: number) => req<{ version: number }>('POST', `/api/files/${encodeURIComponent(id)}/reviewed`, { version }),
  /** Save an edited Office file (docx, xlsx, pptx) as a new Library version. 409 = changed since baseVersion. */
  saveOffice: (id: string, baseVersion: number, data: Uint8Array) => req<Omit<BotFile, 'text'>>('PUT', `/api/files/${encodeURIComponent(id)}/office${q({ baseVersion })}`, undefined, { type: 'application/octet-stream', data: new Blob([data as BlobPart]) }),
  /** Whether LibreOffice is installed on the machine running the server (the optional PDF path for Office files). */
  officeInfo: () => req<{ soffice: boolean }>('GET', '/api/office/info'),
  restoreFile: (id: string, version: number) => req<unknown>('POST', `/api/files/${encodeURIComponent(id)}/restore`, { version }),
  docDiff: (kind: 'file' | 'canvas', id: string, v: number) => req<DocDiff>('GET', `/api/${kind === 'file' ? 'files' : 'canvases'}/${encodeURIComponent(id)}/versions/${v}/diff`),
  revertDoc: (kind: 'file' | 'canvas', id: string, version: number) => req<unknown>('POST', `/api/${kind === 'file' ? 'files' : 'canvases'}/${encodeURIComponent(id)}/revert`, { version }),
  deleteFile: (id: string) => req<void>('DELETE', `/api/files/${encodeURIComponent(id)}`),
  renameFile: (id: string, name: string) => req<Omit<BotFile, 'text'>>('POST', `/api/files/${encodeURIComponent(id)}/rename`, { name }),
  duplicateFile: (id: string) => req<Omit<BotFile, 'text'>>('POST', `/api/files/${encodeURIComponent(id)}/duplicate`),
  renameCanvas: (id: string, title: string) => req<unknown>('POST', `/api/canvases/${encodeURIComponent(id)}/rename`, { title }),
  // settings / machines / box
  settings: () => req<Settings>('GET', '/api/settings'),
  /** The server merges a partial body; send only what changed. */
  patchSettings: (patch: Partial<Settings>) => req<Settings>('PUT', '/api/settings', patch),
  /** Settings an organization's MDM profile fixes (keys only), and the organization's name when it gave one. */
  managedSettings: () => req<{ managed: boolean; keys: string[]; organization?: string }>('GET', '/api/settings/managed'),
  providers: () => req<ProviderInfo[]>('GET', '/api/providers'),
  /** The models offered for background work, the cheapest preselected, and what is stored. */
  backgroundModelOptions: () => req<BackgroundModelInfo>('GET', '/api/providers/background-model'),
  claudePlan: () => req<ClaudePlanStatus>('GET', '/api/claude-plan/status'),
  claudeSignin: () => req<ClaudePlanSignin>('POST', '/api/claude-plan/signin'),
  claudeSigninState: () => req<ClaudePlanSignin>('GET', '/api/claude-plan/signin'),
  claudeSigninOpen: () => req<ClaudePlanSignin>('POST', '/api/claude-plan/signin/open'),
  claudeSigninCode: (code: string) => req<ClaudePlanSignin>('POST', '/api/claude-plan/signin/code', { code }),
  claudeSigninCancel: () => req<ClaudePlanSignin>('DELETE', '/api/claude-plan/signin'),
  defaultCodingEngine: () => req<{ engine: CodeEngineId }>('GET', '/api/claude-code/default-engine'),
  setCodingEngine: (engine: CodeEngineId) => req<{ engine: CodeEngineId }>('PUT', '/api/claude-code/default-engine', { engine }),
  refreshClaudeModels: () => req<ClaudePlanStatus>('POST', '/api/claude-plan/models/refresh'),
  setClaudePlan: (patch: { enabled?: boolean; prewarm?: boolean }) => req<ClaudePlanStatus>('PUT', '/api/claude-plan/config', patch),
  chatgpt: () => req<{ status: string; viaCodex?: boolean; sharing: boolean; email?: string; name?: string; usage: number | null; usageNote: string; manageUrl: string; planFallback: boolean }>('GET', '/api/chatgpt'),
  localRuntimes: () => req<{ active: string; endpoint: string; last4?: string; models?: string[]; quickEngine?: string | null; runtimes: { id: string; label: string; installed: boolean; running: boolean; logprobs: boolean; embeddings: boolean }[] }>('GET', '/api/local-runtimes'),
  saveLocalEndpoint: (url: string, key?: string, models?: string[]) => req<{ url: string }>('PUT', '/api/local-endpoint', { url, ...(key ? { key } : {}), ...(models ? { models } : {}) }),
  // owner-defined OpenAI-compatible providers
  /** What Tabs believes about a model (context window, vision, ...), after the owner's overrides. */
  modelCaps: (model: string) => req<ModelCapsInfo>('GET', `/api/providers/caps?model=${encodeURIComponent(model)}`),
  /** Capabilities of every usable model in the connected lists (the picker's chips). */
  providerCaps: () => req<ModelCapsInfo[]>('GET', '/api/providers/caps'),
  machines: async () => list<Machine>(await req('GET', '/api/machines'), 'machines'),
  devices: async () => list<Device>(await req('GET', '/api/devices'), 'devices'),
  pairStart: (url: string, scope?: PairScope) => req<PairStartResponse>('POST', '/api/devices/pair/start', { url, phone: true, ...(scope ? { scope } : {}) }), // the Settings > Serving code is the one a phone scans: only a code minted with `phone` may pair as one
  instance: () => req<InstanceInfo>('GET', '/api/instance'),
  // A computer that pairs chooses its own id, so it is encoded: another path would be another device, or another route.
  renameDevice: (id: string, name: string | null) => req<{ id: string; label: string }>('PUT', `/api/devices/${encodeURIComponent(id)}/name`, { name }),
  setDeviceCommands: (id: string, setting: CommandsSetting | null) => req<{ id: string; commands: DeviceCommands | null }>('PUT', `/api/devices/${encodeURIComponent(id)}/commands`, { setting }),
  setDeviceSecrets: (id: string, on: boolean) => req<{ id: string; label: string; secrets: boolean }>('PUT', `/api/devices/${encodeURIComponent(id)}/secrets`, { on }),
  revokeDevice: (id: string) => req<{ ok: boolean; phoneTopicReset?: boolean }>('DELETE', `/api/devices/${encodeURIComponent(id)}`),
  /** Forget an offline computer's stale machine row; the server answers 409 while it is online or the home one. */
  removeMachine: (id: string) => req<{ ok: boolean }>('DELETE', `/api/devices/${encodeURIComponent(id)}/machine`),
  // Browser & Mac capture (plugin capture)
  captureStatus: () => req<{ paired: boolean; createdAt: number | null; targetAgentId: string | null }>('GET', '/api/capture/status'),
  captureToken: () => req<{ token: string }>('POST', '/api/capture/token'),
  revokeCapture: () => req<void>('DELETE', '/api/capture/token'),
  setCaptureTarget: (targetAgentId: string) => req<unknown>('PUT', '/api/capture/settings', { targetAgentId }),
  boxSetup: (act?: 'start' | 'install' | 'image') => req<SetupBoxStatus>(act ? 'POST' : 'GET', `/api/setup/box${act ? `/${act}` : ''}`),
  box: (agentId: string) => req<BoxResponse>('GET', `/api/agents/${encodeURIComponent(agentId)}/box`),
  stopBox: (agentId: string) => req<BoxResponse>('POST', `/api/agents/${encodeURIComponent(agentId)}/box/stop`),
  resetBox: (agentId: string) => req<unknown>('POST', `/api/agents/${encodeURIComponent(agentId)}/box/reset`),
  computerBoxes: () => req<BoxInfo[]>('GET', '/api/computer/boxes'),
  boxAct: (agentId: string, act: 'update' | 'snapshot' | 'cleanup' | 'restore' | 'start', body?: { wipe?: boolean }) => req<{ state: BoxState; freedBytes?: number }>('POST', `/api/agents/${encodeURIComponent(agentId)}/box/${act}`, body ?? {}),
  boxPrefs: (agentId: string, p: BoxPrefs) => req<{ memoryGb: number; dock: boolean }>('PATCH', `/api/agents/${encodeURIComponent(agentId)}/box/prefs`, p),
  cleanupOrphans: () => req<{ removed: string[] }>('POST', '/api/computer/cleanup-orphans'),
  // Chrome import (plugin chromeimport)
  chromeStatus: () => req<{ available: boolean; label?: string; hint?: string }>('GET', '/api/chromeimport/status'),
  chromeOrigins: (profile?: string, browser?: string) => req<{ machine: string; profiles: ChromeProfile[]; origins: ChromeOrigin[] }>('GET', `/api/chromeimport/origins${q({ profile, browser })}`),
  chromeImport: (b: { agentId: string; sites: string[]; profile?: string; browser?: string; expiry?: ChromeExpiry; allowSensitive?: string[] }) => req<ChromeImportResult>('POST', '/api/chromeimport/import', b),
  chromeGrants: (agentId: string) => req<ChromeGrant[]>('GET', `/api/chromeimport/grants${q({ agentId })}`),
  chromeWebShared: (site: string) => req<ChromeWebShare[]>('GET', `/api/chromeimport/web-shared${q({ site })}`),
  chromeGrantsAll: () => req<ChromeLogin[]>('GET', '/api/chromeimport/grants/all'),
  chromeSignin: (b: { agentId: string; site: string; expiry?: ChromeExpiry; allowSensitive?: string[] }) => req<{ opened: true; site: string }>('POST', '/api/chromeimport/signin', b),
  chromeSigninDone: (b: { agentId: string; site: string; expiry?: ChromeExpiry; allowSensitive?: string[] }) => req<{ imported: Record<string, number> }>('POST', '/api/chromeimport/signin/done', b),
  chromeRevoke: (id: string) => req<{ status: 'removed' | 'pending' }>('DELETE', `/api/chromeimport/grants/${encodeURIComponent(id)}`),
  // Details > Logins of a Bot (plugin boathouse-browser, served from chromeimport's grants): no values anywhere
  // The owner's own bookmarks (plugin bookmarks, owner only)
  bookmarks: () => req<{ items: Bookmark[]; imported: boolean }>('GET', '/api/bookmarks'),
  bookmarkAdd: (b: { kind?: 'url' | 'folder'; title?: string; url?: string; parent?: string; pos?: number }) => req<Bookmark>('POST', '/api/bookmarks', b),
  bookmarkEdit: (id: string, b: { title?: string; url?: string; parent?: string; pos?: number }) => req<Bookmark>('PATCH', `/api/bookmarks/${encodeURIComponent(id)}`, b),
  bookmarkDelete: (id: string) => req<{ ok: true }>('DELETE', `/api/bookmarks/${encodeURIComponent(id)}`),
  bookmarkRemoveImported: () => req<{ removed: number }>('DELETE', '/api/bookmarks/import'),
  bookmarkImport: (rows: { title: string; url: string; path?: string }[]) => req<{ added: number }>('POST', '/api/bookmarks/import', { rows }),
  localServers: () => req<{ servers: { port: number; pid: number; name: string; cwd?: string; ours: boolean }[] }>('GET', '/api/boathouse-browser/servers'),
  /** Linked servers' dev-server ports (each peer lists none while its Port forwarding setting is off) and the forwards open on this computer. */
  remotePorts: () => req<{ peers: { id: string; name: string; ports: { port: number; name: string; folder?: string }[]; any?: boolean; error?: string }[]; forwards: { id: string; peer: string; peerName: string; remotePort: number; localPort: number }[] }>('GET', '/api/mesh/remote-ports'),
  forwardPort: (peer: string, port: number) => req<{ forward: { id: string; peer: string; peerName: string; remotePort: number; localPort: number } }>('POST', '/api/mesh/forward', { peer, port }),
  unforwardPort: (id: string) => req<{ ok: true }>('DELETE', `/api/mesh/forward/${encodeURIComponent(id)}`),
  stopLocalServer: (pid: number, port: number) => req<{ ok: true }>('POST', '/api/boathouse-browser/servers/stop', { pid, port }),
  botLogins: (id: string) => req<{ logins: BotLogin[] }>('GET', `/api/boathouse-browser/${encodeURIComponent(id)}/logins`),
  botLoginSites: (id: string) => req<{ sites: { site: string; from: 'tab' | 'chrome'; cookies: number }[] }>('GET', `/api/boathouse-browser/${encodeURIComponent(id)}/login-sites`),
  botLoginShare: (id: string, site: string) => req<{ ok: true }>('POST', `/api/boathouse-browser/${encodeURIComponent(id)}/logins`, { site }),
  botLoginRevoke: (id: string, site: string) => req<{ status: 'removed' | 'pending' }>('DELETE', `/api/boathouse-browser/${encodeURIComponent(id)}/logins/${encodeURIComponent(site)}`),
  // Logins copied from the owner's Chrome to Bots (plugin boathouse-browser): dates and counts only
  copiedLogins: () => req<{ logins: CopiedLogin[] }>('GET', '/api/boathouse-browser/logins/copied'),
  copiedSignOut: (id: string, site: string) => req<{ status: 'removed' | 'pending' }>('DELETE', `/api/boathouse-browser/${encodeURIComponent(id)}/copied/${encodeURIComponent(site)}`),
  signOutEverywhere: () => req<{ bots: number; sites: number }>('POST', '/api/boathouse-browser/logins/sign-out-all'),
  // Where a Bot's browser runs, and which computer's app Bot tabs open on (plugin boathouse-browser)
  botBackend: (id: string) => req<BotBackendInfo>('GET', `/api/boathouse-browser/${encodeURIComponent(id)}/backend`),
  setBotBackend: (id: string, backend: BrowserBackend | null) => req<{ backend: BrowserBackend | null; effective: BrowserBackend; restarted: boolean }>('PUT', `/api/boathouse-browser/${encodeURIComponent(id)}/backend`, { backend }),
  browserDevices: () => req<{ devices: { id: string; name: string; activeAt: number }[]; preferred: { id: string; name: string; connected: boolean } | null }>('GET', '/api/boathouse-browser/devices'),
  setBrowserDevice: (device: string | null) => req<{ ok: true }>('PUT', '/api/boathouse-browser/relay-device', { device }),
  chromeForget: (agentId: string) => req<{ status: 'removed' | 'pending'; count: number }>('POST', '/api/chromeimport/forget', { agentId }),
  // live view (the `computer` plugin)
  display: (agentId: string) => req<DisplayResponse>('GET', `/api/agents/${encodeURIComponent(agentId)}/display`),
  wakeDisplay: (agentId: string) => req<DisplayResponse>('POST', `/api/agents/${encodeURIComponent(agentId)}/display/wake`),
  setDisplayControl: (agentId: string, on: boolean, note?: string) => req<{ control: boolean }>('POST', `/api/agents/${encodeURIComponent(agentId)}/display/control`, { on, ...(note ? { note } : {}) }),
  /** A current screenshot as an object URL (revoke it when done). */
  displayShot: async (agentId: string): Promise<string> => {
    const conn = await getConnection()
    const res = await fetch(`${conn.url}/api/agents/${encodeURIComponent(agentId)}/display/screenshot`, { headers: { authorization: `Bearer ${conn.token}` } })
    if (!res.ok) throw new ApiError(res.status, 'No screenshot right now')
    return URL.createObjectURL(await res.blob())
  },
  /** A preview's look at the screen: a small still as an object URL (revoke it when done), or null when the screen is off. Never starts the Bot's computer and is not counted as use of it. */
  displayPeek: async (agentId: string): Promise<string | null> => {
    const conn = await getConnection()
    const res = await fetch(`${conn.url}/api/agents/${encodeURIComponent(agentId)}/display/screenshot?peek=1`, { headers: { authorization: `Bearer ${conn.token}` } })
    if (res.status === 204) return null
    if (!res.ok) throw new ApiError(res.status, 'No screenshot right now')
    return URL.createObjectURL(await res.blob())
  },
  // themes: Open VSX search and install, and the server's themes folder
  openVsxSearch: (q: string, sort: string, offset = 0) => req<{ total: number; offset: number; items: OpenVsxHit[] }>('GET', `/api/themes/openvsx/search?q=${encodeURIComponent(q)}&sort=${sort}&offset=${offset}`),
  openVsxInstall: (ext: string) => req<{ version: string; ids: string[]; skipped: string[] }>('POST', '/api/themes/openvsx/install', { ext }),
  envThemes: () => req<{ current: { id: string; setAt: number } | null; themes: EnvThemeInfo[] }>('GET', '/api/themes/environment'),
  envThemeAdd: (id: string, follow: boolean, pick: boolean) => req<{ ids: string[] }>('POST', `/api/themes/environment/${encodeURIComponent(id)}/add`, { follow, pick }),
  /** A published theme's background image as an object URL (revoke it when done). */
  envThemeBackground: async (id: string): Promise<string> => {
    const conn = await getConnection()
    const res = await fetch(`${conn.url}/api/themes/environment/${encodeURIComponent(id)}/background`, { headers: { authorization: `Bearer ${conn.token}` } })
    if (!res.ok) throw new ApiError(res.status, 'No background image')
    return URL.createObjectURL(await res.blob())
  },
  // missions
  missions: () => req<MissionView[]>('GET', '/api/missions'),
  missionAct: (id: string, verb: 'pause' | 'resume' | 'stop', body?: Record<string, unknown>) => req<MissionView>('POST', `/api/missions/${encodeURIComponent(id)}/${verb}`, body ?? {}),
  missionPatch: (id: string, body: { autoResume?: boolean }) => req<MissionView>('PATCH', `/api/missions/${encodeURIComponent(id)}`, body),
  missionAnswer: (id: string, action: string, body?: Record<string, unknown>) => req<MissionView>('POST', `/api/missions/${encodeURIComponent(id)}/answer`, { action, ...body }),
  // meetings
  meetingsSetup: (client: string) => (isMock() ? Promise.resolve(MOCK_SETUP) : req<MeetingSetup>('GET', `/api/meetings/setup${q({ client })}`)),
  meetingsUpcoming: async () => (isMock() ? [] : list<UpcomingMeeting>(await req('GET', '/api/meetings/upcoming'), 'meetings')),
  meetings: async () => list<Meeting>(await req('GET', '/api/meetings'), 'meetings'),
  meeting: (id: string) => req<Meeting>('GET', `/api/meetings/${encodeURIComponent(id)}`),
  meetingStart: (b: { agentId?: string; title?: string; calendarEventId?: string; attendees?: string[]; system: ThemTrack | 'mic' }) => req<Meeting>('POST', '/api/meetings', b),
  meetingNotes: (id: string, text: string) => req<unknown>('PUT', `/api/meetings/${encodeURIComponent(id)}/notes`, { text }),
  meetingChunk: (id: string, track: 'me' | 'them', seq: number, t0: number, blob: Blob, o: { fast?: boolean; end?: number } = {}) =>
    req<{ text: string }>('POST', `/api/meetings/${encodeURIComponent(id)}/chunks${q({ track, seq, t0: Math.round(t0), fast: o.fast ? 1 : undefined, end: o.end ? Math.round(o.end) : undefined })}`, undefined, { type: blob.type || 'audio/webm', data: blob }),
  /** SSE: the merged segment list now, then again whenever one is stored. */
  meetingSegmentStream: async (id: string, signal: AbortSignal) => rawOk(await rawFetch(`/api/meetings/${encodeURIComponent(id)}/segments/stream`, { headers: { accept: 'text/event-stream' }, signal })),
  meetingSegments: async (id: string) => list<MeetingSegment>(await req('GET', `/api/meetings/${encodeURIComponent(id)}/segments`), 'segments'),
  meetingEnd: (id: string, text?: string) => req<unknown>('POST', `/api/meetings/${encodeURIComponent(id)}/end`, text === undefined ? {} : { text }),
  meetingSummarize: (id: string) => req<unknown>('POST', `/api/meetings/${encodeURIComponent(id)}/summarize`),
  meetingSpeakers: async (id: string) => (isMock() ? [] : list<MeetingSpeaker>(await req('GET', `/api/meetings/${encodeURIComponent(id)}/speakers`), 'speakers')),
  renameSpeaker: (id: string, name: string) => req<MeetingSpeaker>('PUT', `/api/meetings/speakers/${encodeURIComponent(id)}`, { name }),
  meetingPrefs: () => (isMock() ? Promise.resolve(DEFAULT_MEETING_PREFS) : req<MeetingPrefs>('GET', '/api/meetings/prefs')),
  setMeetingPrefs: (patch: Partial<MeetingPrefs>) => req<MeetingPrefs>('PUT', '/api/meetings/prefs', patch),
  meetingLive: (id: string) => req<MeetingLive>('POST', `/api/meetings/${encodeURIComponent(id)}/live`),
  meetingNotesView: (id: string) => req<MeetingNotesView>('GET', `/api/meetings/${encodeURIComponent(id)}/notes-view`),
  meetingBrief: (id: string) => req<{ fileId: string; path: string }>('POST', `/api/meetings/${encodeURIComponent(id)}/brief`),
  meetingExpand: (id: string) => req<{ markdown: string }>('POST', `/api/meetings/${encodeURIComponent(id)}/expand`),
  meetingHints: async (id: string, after?: number) => (isMock() ? [] : list<MeetingHint>(await req('GET', `/api/meetings/${encodeURIComponent(id)}/hints${q({ after })}`), 'hints')),
  meetingLookup: (id: string, query: string) => req<{ hits: RetrievalHit[] }>('POST', `/api/meetings/${encodeURIComponent(id)}/lookup`, { q: query }),
  meetingAssist: async (id: string, body: { kind: MeetingAssistKind; q?: string; segId?: string; image?: { mediaType: 'image/jpeg' | 'image/png'; data: string } }, signal: AbortSignal) =>
    rawOk(await rawFetch(`/api/meetings/${encodeURIComponent(id)}/assist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal, timeoutMs: 120_000 })),
  meetingClassifier: () => (isMock() ? Promise.resolve({ active: true, message: 'Local classifier: active' }) : req<{ active: boolean; message: string }>('GET', '/api/meetings/classifier')),
  meetingClassify: (id: string, text: string) => req<{ question: boolean }>('POST', `/api/meetings/${encodeURIComponent(id)}/classify`, { text }),
  recovery: () => req<import('./lib/recovery').RecoveryState>('GET', '/api/recovery'),
  recoveryResume: (id: string) => req<unknown>('POST', `/api/recovery/${encodeURIComponent(id)}/resume`),
  recoveryDismiss: (id: string) => req<unknown>('POST', `/api/recovery/${encodeURIComponent(id)}/dismiss`),
  recoveryResumeAll: () => req<{ results: import('./lib/recovery').ResumeResult[] }>('POST', '/api/recovery/resume-all'),
  recoverySettings: (b: { autoResume: 'ask' | 'auto' }) => req<unknown>('PUT', '/api/recovery/settings', b),
  meetingAsk: (b: { q: string; meetingIds?: string[]; agentId?: string }) => req<{ answer: string; meetings: { id: string; title: string }[] }>('POST', '/api/meetings/ask', b),
}

/** errText for a failed file save or edit: a dropped connection gets file wording, not the chat's "message is kept". */
export function fileErrText(e: unknown): string {
  return !devModeOn() && isNetworkError(e) ? FILE_OFFLINE_ERROR : errText(e)
}

/** An error for the UI: raw in Dev mode, a plain sentence otherwise (the full error goes to the console). */
export function errText(e: unknown): string {
  const raw = redact(e instanceof Error ? e.message : String(e))
  if (devModeOn()) return raw
  if (isNetworkError(e)) return OFFLINE_ERROR
  const shown = shownError(raw, false)
  if (shown !== raw) console.error(redact(String((e as Error)?.stack ?? e)))
  return shown
}
