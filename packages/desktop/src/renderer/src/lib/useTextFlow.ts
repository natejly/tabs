import { useCallback, useEffect, useReducer, useRef } from 'react'
import { flowExpiry, flowStep, flowTyping, openText, type TextFlow, type TypingEntry } from './typing'

/** Which Bots are typing right now (text tokens streaming), with the 600ms hold that stops a brief gap from flickering. Returns the ids and `toolStarted` for the live tool_use signal. Re-renders only when the set can change. */
export function useTextFlow(entries: TypingEntry[], sessionId: string | undefined, on: boolean): { typing: string[]; toolStarted: (botId: string) => void } {
  const flow = useRef(new Map<string, TextFlow>())
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const now = Date.now()
  flow.current = on ? flowStep(flow.current, openText(entries, sessionId), now) : new Map()
  const typing = flowTyping(flow.current, now)
  const wake = flowExpiry(flow.current, now)
  useEffect(() => {
    if (wake === undefined) return
    const t = setTimeout(bump, wake + 5)
    return () => clearTimeout(t)
  })
  const toolStarted = useCallback((botId: string) => {
    const f = flow.current.get(botId)
    if (f && !f.ended) { flow.current.set(botId, { ...f, ended: true }); bump() }
  }, [])
  return { typing, toolStarted }
}
