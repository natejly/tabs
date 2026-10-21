import { fillerFor } from './filler'

export type Phase = 'listening' | 'thinking' | 'speaking' | 'waiting' | 'ending'
export interface TalkState {
  phase: Phase
  busy: boolean
  ttsPlaying: boolean
  now: number
  lastActivity: number
  lastFiller: number
  announced: string[]
  /** Approvals on screen that are still undecided: the call is paused (utterances are not sent) until they resolve. */
  pending: string[]
}
export interface TalkCfg { bargeLevel: number; idleEndMs: number; fillerGapMs: number }
export const DEFAULT_TALK_CFG: TalkCfg = { bargeLevel: 0.04, idleEndMs: 5 * 60_000, fillerGapMs: 4000 }

export type TalkEvent =
  | { type: 'speechStart'; level: number; ttsPlaying: boolean }
  | { type: 'utterance'; text: string }
  | { type: 'botText' }
  | { type: 'botBusy'; busy: boolean }
  | { type: 'tts'; playing: boolean }
  | { type: 'toolStart'; name: string; input?: unknown }
  | { type: 'approvalPending'; id: string }
  | { type: 'approvalResolved'; id: string }
  | { type: 'tick'; nowMs: number }
  | { type: 'end'; reason: string }

export type TalkAction =
  | { type: 'stopSpeech' }
  | { type: 'interrupt' }
  | { type: 'send'; text: string }
  | { type: 'say'; text: string }
  | { type: 'end'; reason: string }

export const createTalkState = (nowMs: number): TalkState =>
  ({ phase: 'listening', busy: false, ttsPlaying: false, now: nowMs, lastActivity: nowMs, lastFiller: -Infinity, announced: [], pending: [] })

const settle = (s: TalkState): TalkState =>
  s.phase === 'ending' ? s : { ...s, phase: s.ttsPlaying ? 'speaking' : s.pending.length ? 'waiting' : s.busy ? 'thinking' : 'listening' }

export function talkReduce(s: TalkState, e: TalkEvent, cfg: TalkCfg = DEFAULT_TALK_CFG): { state: TalkState; actions: TalkAction[] } {
  const none = { state: s, actions: [] as TalkAction[] }
  if (s.phase === 'ending' && e.type !== 'tick') return none
  const touch = (x: TalkState): TalkState => ({ ...x, lastActivity: x.now })
  switch (e.type) {
    case 'speechStart': {
      if (e.ttsPlaying || s.ttsPlaying) {
        if (e.level < cfg.bargeLevel) return none // echo of our own TTS
        const actions: TalkAction[] = [{ type: 'stopSpeech' }]
        if (s.busy) actions.push({ type: 'interrupt' })
        return { state: settle(touch({ ...s, ttsPlaying: false })), actions }
      }
      return { state: touch(s), actions: [] }
    }
    case 'utterance': {
      const text = e.text.trim()
      if (!text) return none
      if (s.pending.length) return { state: touch(s), actions: [] } // paused: nothing is ever approved or answered by voice
      const actions: TalkAction[] = []
      if (s.ttsPlaying) actions.push({ type: 'stopSpeech' })
      if (s.busy) actions.push({ type: 'interrupt' })
      actions.push({ type: 'send', text })
      return { state: touch({ ...s, ttsPlaying: false, busy: true, phase: 'thinking' }), actions }
    }
    case 'botText': return { state: touch(s), actions: [] }
    case 'botBusy': return { state: settle(touch({ ...s, busy: e.busy, pending: e.busy ? s.pending : [] })), actions: [] }
    case 'tts': return { state: settle(touch({ ...s, ttsPlaying: e.playing })), actions: [] }
    case 'toolStart': {
      const st = touch(s)
      if (s.now - s.lastFiller < cfg.fillerGapMs) return { state: st, actions: [] }
      return { state: { ...st, lastFiller: s.now }, actions: [{ type: 'say', text: fillerFor(e.name, e.input) }] }
    }
    case 'approvalPending': {
      if (s.announced.includes(e.id)) return none
      return { state: settle(touch({ ...s, announced: [...s.announced, e.id], pending: [...s.pending, e.id] })), actions: [{ type: 'say', text: 'I need your OK on screen' }] }
    }
    case 'approvalResolved': return s.pending.includes(e.id) ? { state: settle(touch({ ...s, pending: s.pending.filter((x) => x !== e.id) })), actions: [] } : none
    case 'tick': {
      const st = { ...s, now: e.nowMs }
      if (s.phase !== 'ending' && !s.busy && !s.ttsPlaying && e.nowMs - s.lastActivity >= cfg.idleEndMs)
        return { state: { ...st, phase: 'ending' }, actions: [{ type: 'say', text: 'Ending our call' }, { type: 'end', reason: 'idle' }] }
      return { state: st, actions: [] }
    }
    case 'end':
      return { state: { ...s, phase: 'ending' }, actions: [{ type: 'stopSpeech' }, ...(s.busy ? [{ type: 'interrupt' } as const] : []), { type: 'end', reason: e.reason }] }
  }
}
