/**
 * The run loop: look at the screen, let the planner write command
 * lines, run each line the moment it is complete, then look again. Everything it touches comes in through `Deps`, so tests drive it with fakes.
 * Not here, on purpose: voice, the overlay, the pointer lane and a separate safety gate (each action goes through the Bot computer's tool instead).
 */
import { sig } from '../computer/feedback.js'
import { confirmedLine, describe, toComputer, type ComputerInput } from './actions.js'
import { isRejected, LineParser, MUTATING, type Command, type Parsed } from './grammar.js'
import { buildContext, flat, systemPrompt } from './prompt.js'

export interface Frame { jpegBase64: string; width: number; height: number }

export type RunStatus = 'done' | 'asked' | 'stopped' | 'denied' | 'blocked' | 'off' | 'limit' | 'timeout' | 'stuck' | 'error'
/** Why a run is over when something outside the planner says so: from `look` or `act`, or as the abort reason of `Deps.signal`. */
export class RunEnd { constructor(readonly status: RunStatus, readonly summary: string, /** The owner's own words that ended it, for the Bot. */ readonly owner?: string) {} }

export interface ActResult {
  text: string
  isError: boolean
  /** The owner or a policy said no, the computer is off, ...: the run ends, it does not look for another way. */
  end?: RunEnd
}
export interface PlanRequest { system: string; context: string; images: Frame[]; signal: AbortSignal }
export interface Limits {
  /** Model calls in the whole run: planner replies, the retry after a failed one, and the done check. */
  maxCalls: number
  maxSeconds: number
  /** Acting commands in the whole run. */
  maxActions: number
  /** Commands run from one planner reply; the rest wait for a fresh screenshot. */
  maxPerTurn: number
}
/** The most planning calls one run, or all runs of one turn of the Bot, may make. */
export const MAX_CALLS = 40
export const DEFAULT_LIMITS: Limits = { maxCalls: 25, maxSeconds: 480, maxActions: 60, maxPerTurn: 6 }
/** Looks in a row at a screen the run has already seen before it gives up. */
export const MAX_STALE = 3
/** A planner reply is read this far (six commands with the longest text fit); the rest is not read. */
const MAX_REPLY_CHARS = 16_000

export type StepStatus = 'running' | 'done' | 'failed'
export type LoopEvent =
  | { type: 'call'; calls: number }
  | { type: 'step'; id: number; label: string; status: StepStatus; note?: string }
  | { type: 'say'; text: string }

export interface Deps {
  task: string
  /** The screen in real pixels; a smaller screenshot is scaled back to it. */
  screen: { width: number; height: number }
  /** The current screen, or why the run cannot go on (the owner holds it, the computer is off). */
  look(signal: AbortSignal): Promise<Frame | RunEnd>
  /** A region of the screen at full detail (`inspect`). Optional. */
  zoom?(region: { x: number; y: number; width: number; height: number }, signal: AbortSignal): Promise<Frame | undefined>
  /** One call of the Bot computer's `computer` tool, through whatever approvals apply. */
  act(input: ComputerInput, signal: AbortSignal): Promise<ActResult>
  /** The planner model: text chunks of its reply as they arrive. */
  plan(req: PlanRequest): AsyncIterable<string>
  /** Does the screen show the task finished? undefined = could not tell (counts as yes). */
  verify?(summary: string, frame: Frame, signal: AbortSignal): Promise<boolean | undefined>
  /** Let go of whatever the run still holds down. Called once at the end, however it ends; must not throw. */
  release?(held: string[]): Promise<void>
  onEvent?(e: LoopEvent): void
  signal: AbortSignal
  limits?: Partial<Limits>
  sleep?(ms: number, signal: AbortSignal): Promise<void>
  now?(): number
}

export interface RunResult { status: RunStatus; summary: string; calls: number; actions: number; /** `done` checked against the screen: false when the check said no and the planner insisted. */ verified?: boolean; /** What the owner wrote instead of approving a step. */ owner?: string }

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) return resolve()
  const t = setTimeout(done, ms)
  function done(): void { clearTimeout(t); signal.removeEventListener('abort', done); resolve() }
  signal.addEventListener('abort', done, { once: true })
})

/** What the `computer` tool answers when an action really ran. Anything else is a refusal the planner must read. */
const RAN = /^(Done: |Moved the pointer|Screenshot attached|Waited )/
const OWNER_HAS_SCREEN = /owner is controlling the screen|asked the owner to take the screen|owner has the screen/i
const ACTION_LIMIT = /^Action limit reached/
const firstLine = (s: string): string => (s.split('\n')[0] ?? '').slice(0, 300)

/** The element list in a `computer` result (the `[n] ...` lines), and the numbers in it. */
export function elementsOf(text: string): { text: string; ids: Set<number> } {
  const lines = text.split('\n').filter((l) => /^\s*\[\d+\]/.test(l)).slice(0, 150)
  const ids = new Set<number>()
  for (const l of lines) ids.add(Number(/\[(\d+)\]/.exec(l)![1]))
  return { text: lines.join('\n').slice(0, 8000), ids }
}

/** What the tool said changed (its step feedback): the diff lines only, not the element list or the hints meant for a model that calls the tool itself. */
export function feedbackOf(text: string): string {
  return text.split('\n').slice(1).map((l) => l.trim()).filter((l) => /^(What changed|URL:|Title:|Focus:|New:|Gone:|Dialog\/error:|The screen changed|STALLED|Retry limit)/.test(l)).join(' ').slice(0, 300)
}

/** An action that took longer than this was waiting on the owner (an approval card): the wait is not charged to the run's time limit. */
const ACT_BUDGET_MS = 15_000

export async function runLoop(d: Deps): Promise<RunResult> {
  const lim = { ...DEFAULT_LIMITS, ...d.limits }
  const sleep = d.sleep ?? defaultSleep
  const now = d.now ?? Date.now
  const emit = (e: LoopEvent): void => { try { d.onEvent?.(e) } catch { /* a listener never breaks the run */ } }
  let started = now()
  const held = new Set<string>()
  const confirmed: string[] = []
  const notes: string[] = []
  const screens = new Set<string>() // every screen the planner was shown
  let feedback: string[] = []
  let zooms: { label: string; frame: Frame }[] = []
  let lastText: string | undefined // the latest `computer` result that carries an element list
  let calls = 0, actions = 0, stepId = 0, emptyReplies = 0, refusedDone = false, sameBatch = 0, planFailures = 0, stale = 0
  let prevBatch = ''
  let waited = 0 // ms spent waiting on the owner
  let mutated = false, mutatedEver = false
  const end = (status: RunStatus, summary: string, verified?: boolean): RunResult => ({ status, summary, calls, actions, ...(verified === undefined ? {} : { verified }) })
  const ended = (e: RunEnd): RunResult => ({ ...end(e.status, e.summary), ...(e.owner ? { owner: e.owner } : {}) })
  const stopped = (): RunResult => { const why: unknown = d.signal.reason; return why instanceof RunEnd ? ended(why) : end('stopped', 'Stopped.') }
  const spend = (): void => { calls++; emit({ type: 'call', calls }) }
  /** Stop must end the run even when a model call or an action ignores the abort signal: every wait is raced against it. */
  const STOPPED = Symbol('stopped')
  const until = <T>(p: Promise<T>): Promise<T | typeof STOPPED> => new Promise((resolve, reject) => {
    if (d.signal.aborted) { p.catch(() => undefined); return resolve(STOPPED) }
    const stop = (): void => resolve(STOPPED)
    d.signal.addEventListener('abort', stop, { once: true })
    p.then((v) => { d.signal.removeEventListener('abort', stop); resolve(v) }, (e) => { d.signal.removeEventListener('abort', stop); reject(e) })
  })

  try {
    for (;;) {
      if (d.signal.aborted) return stopped()
      if (now() - started - waited > lim.maxSeconds * 1000) return end('timeout', `Stopped after ${lim.maxSeconds} seconds.`)
      if (calls >= lim.maxCalls) return end('limit', `Stopped after ${calls} planning call${calls === 1 ? '' : 's'} without finishing.`)

      // The first look goes through the tool: it starts the screen and the browser, and lists the elements.
      if (lastText === undefined) {
        const r = await until(d.act({ action: 'screenshot' }, d.signal))
        if (r === STOPPED || d.signal.aborted) return stopped()
        if (r.end) return ended(r.end)
        if (OWNER_HAS_SCREEN.test(r.text)) return end('blocked', 'The owner has the screen. Run it again when they hand it back.')
        if (r.isError || !RAN.test(r.text)) return end('error', firstLine(r.text) || 'The computer has no screen.')
        lastText = r.text
        started = now() // a computer the owner asked for in the same message may take minutes to start
      }
      const seen = await until(d.look(d.signal))
      if (seen === STOPPED || d.signal.aborted) return stopped()
      if (seen instanceof RunEnd) return ended(seen)
      const frame = seen
      // A screen it was already shown means the last steps led nowhere (a blinking caret or a loop between two pages included).
      const key = sig(frame.jpegBase64)
      stale = screens.has(key) ? stale + 1 : 0
      screens.add(key)
      if (stale >= MAX_STALE) return end('stuck', 'Stopped: the same screen kept coming back without any progress.')
      if (stale && mutated) feedback.push('The screen is one you were already shown: your last commands got nowhere. Try another way, or say what blocks you.')
      const scale = d.screen.width / Math.max(1, frame.width)
      const els = elementsOf(lastText)

      const turnAc = new AbortController()
      const signal = AbortSignal.any([d.signal, turnAc.signal])
      const parser = new LineParser({ width: frame.width, height: frame.height, ...(els.ids.size ? { elements: els.ids } : {}) })
      spend()
      const context = buildContext({ task: d.task, width: frame.width, height: frame.height, call: calls, maxCalls: lim.maxCalls, held: [...held], confirmed, feedback, notes, elements: els.text, zooms: zooms.map((z) => z.label) })
      const images = [frame, ...zooms.map((z) => z.frame)]
      feedback = []
      zooms = []

      let ran = 0, rejected = false, over = false, onlyScrolls = true, read = 0
      mutated = false
      let doneText: string | undefined
      let ending: RunResult | undefined
      const said: string[] = []
      const batch: string[] = []
      const skipped: string[] = []

      const handle = async (p: Parsed): Promise<void> => {
        if (ending || d.signal.aborted) return
        if (doneText !== undefined) return // lines after `done` never run
        if (rejected || over) { skipped.push(p.raw.slice(0, 80)); return }
        if (isRejected(p)) {
          feedback.push(`rejected "${p.raw.slice(0, 80)}": ${p.reason}`)
          rejected = true
          return
        }
        const cmd: Command = p
        if (cmd.verb === 'done') { doneText = cmd.text; return }
        if (cmd.verb === 'say') { said.push(cmd.text); emit({ type: 'say', text: cmd.text }); return }
        if (cmd.verb === 'note') { notes.push(flat(cmd.text)); return }
        if (ran >= lim.maxPerTurn) { over = true; skipped.push(cmd.raw.slice(0, 80)); return }
        ran++
        batch.push(cmd.raw)
        if (cmd.verb !== 'scroll') onlyScrolls = false
        const id = ++stepId
        const label = describe(cmd)
        const step = (status: StepStatus, note?: string): void => emit({ type: 'step', id, label, status, ...(note ? { note } : {}) })
        step('running')
        const fail = (why: string): void => {
          feedback.push(`"${confirmedLine(cmd)}" did not run: ${why}`)
          rejected = true
          step('failed', why.slice(0, 200))
        }
        if (cmd.verb === 'wait') {
          await sleep(cmd.ms, signal)
          confirmed.push(confirmedLine(cmd))
          step('done')
          return
        }
        if (cmd.verb === 'inspect') {
          const region = { x: Math.round(cmd.x * scale), y: Math.round(cmd.y * scale), width: Math.round(cmd.width * scale), height: Math.round(cmd.height * scale) }
          const z = d.zoom ? await until(d.zoom(region, signal).catch(() => undefined)) : undefined
          if (z === STOPPED) return
          if (!z) return fail('zoom is not available on this computer')
          zooms.push({ label: `the region x=${cmd.x} y=${cmd.y} w=${cmd.width} h=${cmd.height}`, frame: z })
          step('done')
          return
        }
        let inputs: ComputerInput[]
        try { inputs = toComputer(cmd, scale) } catch (e) { return fail(e instanceof Error ? e.message : String(e)) }
        for (const input of inputs) {
          if (actions >= lim.maxActions) { ending = end('limit', `Stopped after ${lim.maxActions} actions.`); step('failed', 'action limit'); return }
          actions++
          // Counted as held before the press runs, so a Stop that lands in the middle of it still lets go. Releasing what was never down is harmless.
          const press = input.action === 'key_down' ? `key:${String(input.text)}` : input.action === 'mouse_down' ? `mouse:${String(input.button ?? 'left')}` : undefined
          const fresh = !!press && !held.has(press)
          if (press) held.add(press)
          const t0 = now()
          const r = await until(d.act(input, signal))
          waited += Math.max(0, now() - t0 - ACT_BUDGET_MS)
          if (r === STOPPED || d.signal.aborted) { step('failed', 'stopped'); return }
          if (press && fresh && (r.isError || !RAN.test(r.text))) held.delete(press)
          if (r.end) { ending = ended(r.end); step('failed', r.end.status === 'denied' ? 'denied' : 'stopped'); return }
          if (OWNER_HAS_SCREEN.test(r.text)) { ending = end('blocked', 'The owner took the screen. Run it again when they hand it back.'); step('failed', 'the owner has the screen'); return }
          if (ACTION_LIMIT.test(r.text)) { ending = end('limit', firstLine(r.text)); step('failed', 'action limit'); return }
          if (r.isError || !RAN.test(r.text)) return fail(firstLine(r.text) || 'the action failed')
          if (input.action === 'key_up') held.delete(`key:${String(input.text)}`)
          else if (input.action === 'mouse_up') held.delete(`mouse:${String(input.button ?? 'left')}`)
          // An acting result carries the element list of the screen after it; older numbers are stale either way.
          if (r.text.startsWith('Done: ')) lastText = r.text
          const fb = feedbackOf(r.text)
          if (fb) feedback.push(`after "${confirmedLine(cmd)}": ${fb}`)
        }
        if (MUTATING.has(cmd.verb)) mutated = mutatedEver = true
        confirmed.push(confirmedLine(cmd))
        step('done')
      }

      const stopReading = (): boolean => !!ending || d.signal.aborted || doneText !== undefined || rejected || over
      let planError: unknown
      const reply = d.plan({ system: systemPrompt({ elements: els.ids.size > 0 }), context, images, signal })[Symbol.asyncIterator]()
      try {
        for (;;) {
          const n = await until(reply.next())
          if (n === STOPPED || n.done) break
          for (const p of parser.feed(n.value)) await handle(p)
          read += n.value.length
          if (stopReading() || read > MAX_REPLY_CHARS) break
        }
        if (!stopReading() && read <= MAX_REPLY_CHARS) for (const p of parser.flush()) await handle(p)
      } catch (e) {
        if (!d.signal.aborted && !turnAc.signal.aborted) planError = e
      } finally {
        turnAc.abort() // the model stops writing once the turn is decided
        void reply.return?.()?.catch(() => undefined)
      }

      if (d.signal.aborted) return stopped()
      if (ending) return ending
      if (planError) {
        const why = planError instanceof Error ? planError.message : String(planError)
        // Plan a turn once more after a model blip, but only when nothing of it ran.
        if (ran === 0 && planFailures++ < 1) { screens.delete(key); await sleep(500, d.signal); continue }
        return end('error', `The planner model failed: ${why.slice(0, 300)}`)
      }
      if (skipped.length) feedback.push(`These lines did not run: ${skipped.slice(0, 5).map((s) => `"${s}"`).join('; ')}. Look at the new screenshot and plan from there.`)

      if (doneText !== undefined) {
        const summary = doneText || said.at(-1) || 'Done.'
        // `done` is checked against the screen once the run changed something; one refusal, then the planner's word stands (and is reported as unconfirmed).
        if (d.verify && mutatedEver && !refusedDone && calls < lim.maxCalls) {
          const after = mutated ? await until(d.look(d.signal)) : frame
          if (after === STOPPED || d.signal.aborted) return stopped()
          let ok: boolean | undefined | typeof STOPPED
          if (!(after instanceof RunEnd)) { spend(); ok = await until(d.verify(doneText, after, d.signal).catch(() => undefined)) }
          if (ok === STOPPED || d.signal.aborted) return stopped()
          if (ok === false) {
            refusedDone = true
            feedback.push('You wrote done, but the screen does not show the task as complete. Check the screenshot and continue, or say what is wrong.')
            continue
          }
          return end('done', summary, ok)
        }
        return end('done', summary, refusedDone ? false : undefined)
      }
      if (ran === 0 && !rejected) {
        if (said.length) return end('asked', said.join(' '))
        if (++emptyReplies >= 2) return end('error', 'The planner wrote no commands.')
        feedback.push('Your last reply had no valid command lines. Reply with commands only.')
        continue
      }
      emptyReplies = 0
      // The same lines again and again on a screen that keeps moving (an animation) are no progress either. Scrolling on is.
      const lines = onlyScrolls ? '' : batch.join('\n')
      sameBatch = lines && lines === prevBatch ? sameBatch + 1 : 0
      prevBatch = lines
      if (sameBatch === 1) feedback.push('You repeated the same commands. If the screen did not change, try another way.')
      if (sameBatch >= 3) return end('stuck', 'Stopped: the same commands kept repeating without finishing the task.')
    }
  } catch (e) {
    if (d.signal.aborted) return stopped()
    return end('error', e instanceof Error ? e.message.slice(0, 300) : String(e))
  } finally {
    if (held.size) await d.release?.([...held]).catch(() => undefined)
  }
}
