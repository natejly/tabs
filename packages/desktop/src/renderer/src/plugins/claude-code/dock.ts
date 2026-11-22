import type { CodeSession } from '@boathouse/protocol'
import type { ComponentType } from 'react'
import { clearSession, getSessions, registerSession, updateSession, type DockSession } from '../../lib/dock'
import { formatElapsed } from '../../lib/talk/pill'
import { isLive, stateLabel } from './text'

const ID = 'claude-code:'
/** What the dock needs from the UI: how to open a session page and the per-session Detail (steer box); Settings is the plugin's. */
export interface CodeDockDeps { open(s: CodeSession): void; stop(id: string): void; Detail(id: string): ComponentType; Settings: ComponentType }

const tone = (s: CodeSession): DockSession['tone'] => (s.state === 'waiting' ? 'busy' : s.state === 'running' ? 'live' : undefined)
const patchOf = (s: CodeSession, d: CodeDockDeps) => ({
  label: s.title, tone: tone(s),
  status: (now: number) => `${stateLabel(s)} · ${formatElapsed(now - (s.startedAt ?? s.createdAt))}${s.step && s.state === 'running' ? ` · ${s.step}` : ''}`,
  controls: [
    { id: 'open', label: 'Open', run: () => d.open(s) },
    { id: 'stop', label: 'Stop', danger: true, run: () => d.stop(s.id) },
  ],
})
const sig = (s: CodeSession) => `${s.title}|${s.state}|${s.step ?? ''}|${s.startedAt ?? ''}`
const seen = new Map<string, string>()

/** Make the dock show exactly one icon per live Claude Code session in `list`; nothing when none is live. */
export function syncCodeDock(list: CodeSession[], d: CodeDockDeps): void {
  const live = list.filter(isLive)
  const want = new Set(live.map((s) => ID + s.id))
  for (const s of getSessions()) if (s.plugin === 'claude-code' && !want.has(s.id)) (clearSession(s.id), seen.delete(s.id))
  for (const s of live) {
    const id = ID + s.id
    const next = sig(s)
    if (seen.get(id) === next && getSessions().some((x) => x.id === id)) continue
    seen.set(id, next)
    if (getSessions().some((x) => x.id === id)) updateSession(id, patchOf(s, d))
    else registerSession({ id, plugin: 'claude-code', icon: 'terminal', Detail: d.Detail(s.id), Settings: d.Settings, ...patchOf(s, d) })
  }
}
