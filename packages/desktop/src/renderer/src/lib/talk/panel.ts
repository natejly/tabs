import type { VoiceOverlayState } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'

const empty: VoiceOverlayState = { active: false, agentId: null, listen: 'always', muted: false, phase: 'listening', lines: [] }
let state: VoiceOverlayState = empty
let n = 1
const subs = new Set<() => void>()
const emit = () => { for (const f of subs) f() }

export const getPanel = (): VoiceOverlayState => state
export function setPanel(p: VoiceOverlayState) { state = p; emit() }
export function patchPanel(p: Partial<VoiceOverlayState>) { state = { ...state, ...p }; emit() }
export function dropLast(who: VoiceOverlayState['lines'][number]['who']): void {
  if (state.lines.at(-1)?.who !== who) return
  state = { ...state, lines: state.lines.slice(0, -1) }
  emit()
}
export function pushLine(who: VoiceOverlayState['lines'][number]['who'], text: string) {
  const t = text.trim()
  if (!t) return
  if (who === 'status' && state.lines.at(-1)?.who === 'status' && state.lines.at(-1)?.text === t) return
  state = { ...state, lines: [...state.lines, { id: n++, who, text: t }].slice(-40) }
  emit()
}
export function usePanel(): VoiceOverlayState {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, getPanel, getPanel)
}
