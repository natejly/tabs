import { req } from '../../api'

const B = '/api/code-mcp'
export type Vars = Record<string, { value: string; secret?: boolean; valueRedacted?: boolean }>
export interface McpRow {
  id: string; name: string; type: 'stdio' | 'http'; enabled: boolean; projects: string[]; approved: boolean; approvedAt?: number; from?: string; muted?: boolean
  command?: string; args?: string[]; env?: Vars; url?: string; headers?: Vars; clientId?: string; hasClientSecret?: boolean
  signIn?: { state: 'signed-in' | 'needs-signin' | 'needs-scope'; since: number; scope?: string }
}
export interface Found {
  key: string; name: string; type?: 'stdio' | 'http'; unsupported?: 'sse'; command?: string; args?: string[]; env?: { name: string; value: string }[]; url?: string; headers?: { name: string; value: string }[]
  valuesToEnter: string[]; dropped: string[]; disabled: boolean; sources: { agent: string; file: string; project?: string }[]
}
export interface AgentSignIn { name: string; status: string; needsSignIn: boolean }
export interface McpForm { name: string; type: 'stdio' | 'http'; command?: string; args?: string[]; env?: Record<string, { value: string | null; secret?: boolean }>; url?: string; headers?: Record<string, { value: string | null; secret?: boolean }>; clientId?: string; clientSecret?: string; projects?: string[]; enabled?: boolean; from?: string; muted?: boolean }

export const codeMcpApi = {
  list: () => req<{ share: boolean; servers: McpRow[]; agentOff: string[]; found: Found[] }>('GET', B),
  add: (b: McpForm) => req<McpRow>('POST', `${B}/servers`, b),
  edit: (id: string, b: Partial<McpForm>) => req<McpRow>('PUT', `${B}/servers/${encodeURIComponent(id)}`, b),
  remove: (id: string) => req<{ ok: true }>('DELETE', `${B}/servers/${encodeURIComponent(id)}`),
  tools: (id: string) => req<{ tools: string[] | null }>('GET', `${B}/servers/${encodeURIComponent(id)}/tools`),
  signature: (id: string) => req<{ signature: string }>('GET', `${B}/servers/${encodeURIComponent(id)}/signature`),
  approve: (id: string, signature: string) => req<McpRow>('POST', `${B}/servers/${encodeURIComponent(id)}/approve`, { signature }),
  signIn: (id: string, b: Record<string, unknown>) => req<{ url?: string; ok?: true }>('POST', `${B}/servers/${encodeURIComponent(id)}/signin`, b),
  signOut: (id: string) => req<McpRow>('POST', `${B}/servers/${encodeURIComponent(id)}/signout`, {}),
  check: (id: string) => req<McpRow>('POST', `${B}/servers/${encodeURIComponent(id)}/check`, {}),
  agentOff: (name: string, off: boolean) => req<{ agentOff: string[] }>('PUT', `${B}/agent-servers/${encodeURIComponent(name)}`, { off }),
  thread: (sid: string) => req<{ share: boolean; servers: { id: string; name: string; approved: boolean; own: boolean; on: boolean | null }[]; skills: Record<string, boolean> }>('GET', `${B}/threads/${encodeURIComponent(sid)}`),
  setThread: (sid: string, b: { servers?: Record<string, boolean | null>; skills?: Record<string, boolean | null> }) => req<unknown>('PUT', `${B}/threads/${encodeURIComponent(sid)}`, b),
  agentSignIns: () => req<{ claude: AgentSignIn[]; codex: AgentSignIn[]; codexInstalled: boolean }>('GET', `${B}/agent-signins`),
  agentLogin: (agent: 'claude' | 'codex', name: string) => req<{ url?: string; out: string; jobId?: string }>('POST', `${B}/agent-signins/${agent}/${encodeURIComponent(name)}/login`, {}),
  codexFinish: (url: string) => req<{ ok: boolean }>('POST', `${B}/agent-signins/codex/finish`, { url }),
}

/** A server found in an agent's config, as the add form's starting values (written values stay behind; references come along). */
export function formOf(f: Found): McpForm {
  const vars = (l?: { name: string; value: string }[]) => Object.fromEntries((l ?? []).map((x) => [x.name, { value: x.value, secret: x.value === '' }]))
  const name = f.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 48) || 'server'
  return f.type === 'stdio' ? { name, type: 'stdio', command: f.command, args: f.args, env: vars(f.env), from: f.sources[0]?.agent } : { name, type: 'http', url: f.url, headers: vars(f.headers), from: f.sources[0]?.agent }
}
