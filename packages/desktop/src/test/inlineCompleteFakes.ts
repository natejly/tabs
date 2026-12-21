// Shared fakes for the inline-complete tests: a manual Clock, a scripted send, and a fake Host over a string.
import { createEngine, DEFAULT_SETTINGS, type Clock, type EngineCfg, type EngineSettings, type Ghost, type Host } from '../renderer/src/plugins/inline-complete/engine'
import type { CompleteRequest, CompleteResult } from '../renderer/src/plugins/inline-complete/client'

export function fakeClock(): Clock & { tick(ms: number): void; pending(): number } {
  let now = 1_000_000
  let timers: { at: number; fn: () => void; id: number }[] = []
  let ids = 0
  return {
    now: () => now,
    after(ms, fn) { const id = ++ids; timers.push({ at: now + ms, fn, id }); return () => { timers = timers.filter((t) => t.id !== id) } },
    tick(ms) {
      const end = now + ms
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
        if (!next) break
        timers = timers.filter((t) => t !== next)
        now = next.at
        next.fn()
      }
      now = end
    },
    pending: () => timers.length,
  }
}

export interface Call { req: CompleteRequest; signal: AbortSignal; resolve(r: CompleteResult): void }

export function rig(over: { settings?: Partial<EngineSettings>; cfg?: Partial<EngineCfg>; host?: Partial<Host> } = {}) {
  const clock = fakeClock()
  const calls: Call[] = []
  const shown: { g: Ghost | null; fresh: boolean }[] = []
  const announced: Ghost[] = []
  const st = { text: '', caret: 0, empty: true, composing: false, picker: false, dictating: false }
  const settings: EngineSettings = { ...DEFAULT_SETTINGS, ...over.settings }
  const host: Host = {
    text: () => st.text, caret: () => st.caret, selectionEmpty: () => st.empty,
    composing: () => st.composing, pickerOpen: () => st.picker, dictating: () => st.dictating,
    show: (g, fresh) => { shown.push({ g, fresh }) },
    announce: (g) => { announced.push(g) },
    ...over.host,
  }
  const engine = createEngine({
    host, clock, settings: () => settings,
    cfg: { surface: 'editor', streamId: 's1', ...over.cfg },
    send: (req, signal) => new Promise<CompleteResult>((resolve) => { calls.push({ req, signal, resolve }) }),
  })
  /** Type `s` at the end: the document grows, the caret follows, the engine hears it. */
  const type = (s: string) => { st.text = st.text.slice(0, st.caret) + s + st.text.slice(st.caret); st.caret += s.length; engine.changed() }
  const set = (text: string, caret = text.length) => { st.text = text; st.caret = caret; engine.changed() }
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
  return { clock, calls, shown, announced, st, settings, engine, type, set, flush, last: () => shown[shown.length - 1] }
}
export const answer = (text: string, model = 'm1', strategy = 'chat'): CompleteResult => ({ kind: 'text', text, model, strategy, ms: 5 })
