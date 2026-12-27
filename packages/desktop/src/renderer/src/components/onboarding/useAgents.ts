import { DEFAULT_PROFILE_ID, type AcpAgentView, type ClaudePlanSignin, type ClaudePlanStatus, type CodexLogin, type CursorStatus, type ProfileStatus, type ProviderInfo, type ProviderUpdateState } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { acpApi } from '../../plugins/acp-engine/api'
import { profilesApi } from '../../plugins/claude-code/api'
import { codexApi } from '../../plugins/codex-cli/api'
import { cursorApi } from '../../plugins/cursor-cli/api'
import { grokApi } from '../../plugins/grok-cli/api'
import { providersChanged } from '../ModelSelect'
import type { AgentId } from './agentSetupLogic'

/** A sign-in Tabs drives: Claude Code's asks for a pasted code, Codex's shows one. */
export type Login = ClaudePlanSignin & Partial<CodexLogin>
export type SignInId = 'claude' | 'codex'

export interface AgentData {
  updates?: ProviderUpdateState
  claude?: ProfileStatus
  codex?: ProfileStatus
  cursor?: CursorStatus
  grok?: CursorStatus
  plan?: ClaudePlanStatus
  chatgpt?: { status: string; sharing: boolean; viaCodex?: boolean }
  providers?: ProviderInfo[]
  acp?: AcpAgentView[]
  found?: { id: string; name: string; path: string }[]
  logins: Partial<Record<SignInId, Login>>
}

const LOGIN = {
  claude: { read: api.claudeSigninState, start: api.claudeSignin, cancel: api.claudeSigninCancel },
  codex: { read: codexApi.login, start: codexApi.startLogin, cancel: codexApi.cancelLogin },
}

/** Everything the Agents section reads. Each answer lands on its own, so one slow CLI holds up only its row; a failed one stays unknown. */
export function useAgents() {
  const [data, setData] = useState<AgentData>({ logins: {} })
  const put = useCallback((p: Partial<AgentData>) => setData((d) => ({ ...d, ...p })), [])
  const putLogin = useCallback((id: SignInId, l: Login) => setData((d) => ({ ...d, logins: { ...d.logins, [id]: l } })), [])

  const read = {
    updates: useCallback((fresh = false) => api.providerUpdates(fresh).then((updates) => put({ updates })).catch(() => {}), [put]),
    status: useCallback((id: AgentId) => {
      if (id === 'claude' || id === 'codex') return profilesApi.status(id === 'claude' ? 'claude-code' : 'codex', DEFAULT_PROFILE_ID).then((s) => put({ [id]: s })).catch(() => {})
      if (id === 'cursor') return cursorApi.status(true).then((cursor) => put({ cursor })).catch(() => {})
      if (id === 'grok') return grokApi.status(true).then((grok) => put({ grok })).catch(() => {})
      return Promise.resolve()
    }, [put]),
    routes: useCallback(() => Promise.all([
      api.claudePlan().then((plan) => put({ plan })).catch(() => {}),
      api.chatgpt().then((chatgpt) => put({ chatgpt })).catch(() => {}),
      api.providers().then((providers) => put({ providers })).catch(() => {}),
    ]), [put]),
    acp: useCallback(() => acpApi.agents(true).then((r) => put({ acp: r.agents })).catch(() => put({ acp: [] })), [put]),
  }
  const { updates, status, routes, acp } = read
  const load = useCallback(() => {
    void updates(); void routes(); void acp()
    for (const id of ['claude', 'codex', 'cursor', 'grok'] as const) void status(id)
    void api.detectedAgents().then((r) => put({ found: r.agents })).catch(() => {})
    for (const id of ['claude', 'codex'] as const) void LOGIN[id].read().then((l) => putLogin(id, l)).catch(() => {}) // one already waiting is picked up again
  }, [updates, status, routes, acp, put, putLogin])
  useEffect(load, [load])

  // While an install runs or a sign-in waits, follow it; when it ends, ask the CLI where it stands now.
  const now = useRef(data)
  now.current = data
  const running = !!data.updates?.job && !data.updates.job.done
  const waiting = data.logins.claude?.phase === 'waiting' || data.logins.codex?.phase === 'waiting'
  useEffect(() => {
    if (!running && !waiting) return
    let busy = false
    const tick = async () => {
      const d = now.current
      if (d.updates?.job && !d.updates.job.done) {
        let next = await api.providerUpdates().catch(() => undefined)
        if (next?.job?.done) {
          // Ask again before the row reads as done: the first answer can have been looked up while the installer was still writing.
          await Promise.all((d.updates.job.ids as AgentId[]).map(status))
          next = await api.providerUpdates().catch(() => next)
        }
        if (next) put({ updates: next })
      }
      for (const id of ['claude', 'codex'] as const) {
        if (d.logins[id]?.phase !== 'waiting') continue
        const l = await LOGIN[id].read().catch(() => undefined)
        if (!l) continue
        if (l.phase === 'done') { await status(id); await routes() }
        putLogin(id, l)
      }
    }
    const timer = setInterval(() => { if (!busy) { busy = true; void tick().finally(() => { busy = false }) } }, 1000)
    return () => clearInterval(timer)
  }, [running, waiting, status, routes, put, putLogin])

  return {
    data, put, read,
    startLogin: async (id: SignInId) => putLogin(id, await LOGIN[id].start()),
    cancelLogin: async (id: SignInId) => { await LOGIN[id].cancel(); putLogin(id, { phase: 'idle' }) },
    sendCode: async (code: string) => putLogin('claude', await api.claudeSigninCode(code)),
    /** The Claude plan switch: Bots think with the same sign-in coding sessions use. */
    useClaude: async () => { const plan = await api.setClaudePlan({ enabled: true }); put({ plan }); providersChanged(); await routes() },
  }
}
