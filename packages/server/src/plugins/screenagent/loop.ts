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
export class RunEnd { constructor(readonly status: RunStatus, /** For the owner's card. */ readonly summary: string, /** What the Bot is told besides the status: our own sentence, never text off the screen. */ readonly bot?: string) {} }
const STEERED = new RunEnd('stopped', 'Stopped: you wrote in the chat.', 'The owner wrote in this chat while it worked. Read their message before anything else; start the screen agent again only if it still fits what they want.')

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
/** The same after replies that only waited: a slow page or a download may show nothing new for a while. */
export const MAX_STILL_WAITS = 8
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
  /** Does the screen look different from when the `computer` tool last listed its elements? Absent: never. */
  changed?(signal: AbortSignal): Promise<boolean>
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
  /** Aborted when the owner writes in the chat: the run ends as soon as the action under way is over, so the Bot can read it. */
  steer?: AbortSignal
  limits?: Partial<Limits>
  sleep?(ms: number, signal: AbortSignal): Promise<void>
  now?(): number
}

export interface RunResult { status: RunStatus; summary: string; calls: number; actions: number; /** `done` checked against the screen: false when the check said no and the planner insisted. */ verified?: boolean; /** See `RunEnd.bot`. */ bot?: string }

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) return resolve()
  const t = setTimeout(done, ms)
  function done(): void { clearTimeout(t); signal.removeEventListener('abort', done); resolve() }
  signal.addEventListener('abort', done, { once: true })
})

/** How an answer of the `computer` tool starts when the action really ran. Anything else is a refusal the planner must read; one that ends the run comes with `ActResult.end`. */
const RAN = /^(Done: |Moved the pointer|Screenshot attached|Waited )/
const ACTION_LIMIT = /^Action limit reached/
/** How the note of a step starts whose call failed: the input goes out before the picture is taken, so nobody knows whether it ran. */
export const MAYBE = 'may have run'
const firstLine = (s: string): string => (s.split('\n')[0] ?? '').slice(0, 300)

/** `kind` is the role and the name (or, for a field with no name, its text), which is all that tells one element from another. `name` only when the line surely has one. */
interface Listed { kind: string; name?: string }
export interface ElementList { text: string; ids: Set<number>; els: Map<number, Listed> }
/** In a page map (its lines end with a box) one quoted text may be the value of an element with no name; these roles have no value. */
const NAMED = /^(button|link|tab|menuitem\w*|treeitem|summary|a)$/

/** The element list in a `computer` result: the `[n] role "name" ...` lines, cut to what the planner is shown, and what each number means. */
export function elementsOf(text: string): ElementList {
  const els: ElementList['els'] = new Map()
  const lines: string[] = []
  let size = 0
  for (const l of text.split('\n')) {
    const m = /^\s*\[(\d+)\]\s*([^"={[]*)("(?:[^"\\]|\\.)*")?(\s*")?/.exec(l)
    if (!m) continue
    if (lines.length >= 150 || (size += l.length + 1) > 8000) break
    lines.push(l)
    const role = m[2]!.trim()
    let name: string | undefined
    try { if (m[3] && (m[4] || !l.trimEnd().endsWith(']') || NAMED.test(role))) name = JSON.parse(m[3]) as string } catch { /* not a name we can quote back */ }
    els.set(Number(m[1]), { kind: [role, m[3]].filter(Boolean).join(' '), ...(name ? { name } : {}) })
  }
  return { text: lines.join('\n'), ids: new Set(els.keys()), els }
}

/**
 * Why `#n` of the list the planner was shown must not be acted on now, or undefined when it is surely the same control. Every action numbers the elements anew.
 * `pressed`: something other than typing ran since; `typed`: the elements typed into since (their text may be part of the line).
 */
export function notTheSame(shown: ElementList, now: ElementList, n: number, o: { pressed: boolean; typed: ReadonlySet<number> }): string | undefined {
  const want = shown.els.get(n)?.kind, have = now.els.get(n)?.kind
  if (want === undefined || want !== have) return `the screen changed, and #${n} is ${have === undefined ? 'gone' : `now ${have}`}. Use the new list.`
  const alike = (l: ElementList): number => [...l.els.values()].filter((e) => e.kind === want).length
  if (alike(shown) === 1 && alike(now) === 1) return undefined
  // One of several that read the same (a "Delete" on every row): the number says which only while nothing in the list moved, and after a press nobody can tell.
  const still = !o.pressed && shown.els.size === now.els.size && [...shown.els].every(([i, e]) => o.typed.has(i) || now.els.get(i)?.kind === e.kind)
  return still ? undefined : `the list has more than one ${want}, and it may have moved since you read it. Use the new list, one of them per reply.`
}

/** What the tool said changed (its step feedback): the diff lines only, not the element list or the hints meant for a model that calls the tool itself. */
export function feedbackOf(text: string): string {
  return text.split('\n').slice(1).map((l) => l.trim()).filter((l) => /^(What changed|URL:|Title:|Focus:|New:|Gone:|Dialog\/error:|The screen changed|STALLED|Retry limit)/.test(l)).join(' ').slice(0, 300)
}

/** Commands after which only the field typed into (or the focus) should differ. */
const TYPING = new Set<Command['verb']>(['type', 'el_type', 'el_focus'])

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
  let lastText = '' // the latest `computer` result that carries an element list
  /** `new`: read by the last thing that ran. `shown`: the planner has read it since. `old`: something ran or waited after it. */
  let list = 'old' as 'new' | 'shown' | 'old'
  let calls = 0, actions = 0, stepId = 0, emptyReplies = 0, refusedDone = false, sameBatch = 0, planFailures = 0, stale = 0, stillWaits = 0
  /** What the last reply did, for judging a screen that did not change: only zoomed in, only waited, or tried something. */
  let did = 'tried' as 'looked' | 'waited' | 'tried'
  let prevBatch = ''
  let waited = 0 // ms spent waiting on the owner
  let mutated = false, mutatedEver = false
  const end = (status: RunStatus, summary: string, verified?: boolean): RunResult => ({ status, summary, calls, actions, ...(verified === undefined ? {} : { verified }) })
  const ended = (e: RunEnd): RunResult => ({ ...end(e.status, e.summary), ...(e.bot ? { bot: e.bot } : {}) })
  /** Over between two actions: Stop, or the owner wrote. An action under way is only cut by Stop. */
  const quit = d.steer ? AbortSignal.any([d.signal, d.steer]) : d.signal
  const stopped = (): RunResult => { const why: unknown = d.signal.aborted ? d.signal.reason : STEERED; return why instanceof RunEnd ? ended(why) : end('stopped', 'Stopped.') }
  const spend = (): void => { calls++; emit({ type: 'call', calls }) }
  /** Stop must end the run even when a model call or an action ignores the abort signal: every wait is raced against it. */
  const STOPPED = Symbol('stopped')
  const until = <T>(p: Promise<T>, by = quit): Promise<T | typeof STOPPED> => new Promise((resolve, reject) => {
    if (by.aborted) { p.catch(() => undefined); return resolve(STOPPED) }
    const stop = (): void => resolve(STOPPED)
    by.addEventListener('abort', stop, { once: true })
    p.then((v) => { by.removeEventListener('abort', stop); resolve(v) }, (e) => { by.removeEventListener('abort', stop); reject(e) })
  })
  /** Have the tool list the elements of the screen as it is now. Returns how the run ended when it could not. */
  const readList = async (): Promise<RunResult | undefined> => {
    const r = await until(d.act({ action: 'screenshot' }, d.signal), d.signal)
    if (r === STOPPED || quit.aborted) return stopped()
    if (r.end) return ended(r.end)
    if (r.isError || !RAN.test(r.text)) return end('error', firstLine(r.text) || 'The computer has no screen.')
    lastText = r.text
    list = 'new'
    return undefined
  }
  const changed = async (): Promise<boolean> => !!d.changed && (await until(d.changed(quit))) === true

  try {
    for (;;) {
      if (quit.aborted) return stopped()
      if (now() - started - waited > lim.maxSeconds * 1000) return end('timeout', `Stopped after ${lim.maxSeconds} seconds.`)
      if (calls >= lim.maxCalls) return end('limit', `Stopped after ${calls} planning call${calls === 1 ? '' : 's'} without finishing.`)

      // The planner gets the elements of the screen it is shown. An action lists them itself; after anything else, or when the picture moved on since
      // (a page that finished loading), they are read again. The first read also starts the screen and the browser.
      let frame: Frame
      for (let read = list !== 'new'; ; read = true) {
        if (read) {
          const first = !lastText
          const no = await readList()
          if (no) return no
          if (first) started = now() // a computer the owner asked for in the same message may take minutes to start
        }
        const seen = await until(d.look(quit))
        if (seen === STOPPED || quit.aborted) return stopped()
        if (seen instanceof RunEnd) return ended(seen)
        frame = seen
        if (read || !(await changed())) break
      }
      if (quit.aborted) return stopped()
      list = 'shown'
      // A screen it was already shown means the last steps led nowhere (a blinking caret or a loop between two pages included).
      const key = sig(frame.jpegBase64)
      // Zooming in and waiting were never meant to change it: the first is not counted (the call limit holds), the second has more patience.
      if (!screens.has(key)) stale = stillWaits = 0
      else if (did === 'tried') stale++
      else if (did === 'waited') stillWaits++
      screens.add(key)
      if (stale >= MAX_STALE) return end('stuck', 'Stopped: the same screen kept coming back without any progress.')
      if (stillWaits >= MAX_STILL_WAITS) return end('stuck', 'Stopped: it kept waiting, and nothing on the screen changed.')
      if (stale && mutated) feedback.push('The screen is one you were already shown: your last commands got nowhere. Try another way, or say what blocks you.')
      const scale = d.screen.width / Math.max(1, frame.width)
      const shown = elementsOf(lastText)

      const turnAc = new AbortController()
      const signal = AbortSignal.any([quit, turnAc.signal])
      const parser = new LineParser({ width: frame.width, height: frame.height, ...(shown.ids.size ? { elements: shown.ids } : {}) })
      spend()
      const context = buildContext({ task: d.task, width: frame.width, height: frame.height, call: calls, maxCalls: lim.maxCalls, held: [...held], confirmed, feedback, notes, elements: shown.text, zooms: zooms.map((z) => z.label) })
      const images = [frame, ...zooms.map((z) => z.frame)]
      feedback = []
      zooms = []

      let ran = 0, rejected = false, over = false, onlyScrolls = true, read = 0, pressed = false
      const typed = new Set<number>()
      const verbs = new Set<Command['verb']>()
      mutated = false
      let doneText: string | undefined
      let ending: RunResult | undefined
      const said: string[] = []
      const batch: string[] = []
      const skipped: string[] = []

      const handle = async (p: Parsed): Promise<void> => {
        if (ending || quit.aborted) return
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
        verbs.add(cmd.verb)
        const id = ++stepId
        const label = describe(cmd)
        const step = (status: StepStatus, note?: string): void => emit({ type: 'step', id, label, status, ...(note ? { note } : {}) })
        step('running')
        const fail = (why: string, maybe = false): void => {
          feedback.push(maybe ? `"${confirmedLine(cmd)}" ${MAYBE}, though it ended with an error (${why}). Check the new screenshot before you repeat it.` : `"${confirmedLine(cmd)}" did not run: ${why}`)
          rejected = true
          step('failed', `${maybe ? `${MAYBE}: ` : ''}${why}`.slice(0, 200))
        }
        if (cmd.verb === 'wait') {
          await sleep(cmd.ms, signal)
          list = 'old'
          confirmed.push(confirmedLine(cmd))
          step('done')
          return
        }
        if (cmd.verb === 'inspect') {
          const region = { x: Math.round(cmd.x * scale), y: Math.round(cmd.y * scale), width: Math.round(cmd.width * scale), height: Math.round(cmd.height * scale) }
          const z = d.zoom ? await until(d.zoom(region, signal).catch(() => undefined)) : undefined
          if (z === STOPPED) return
          if (!z) return fail('zoom is not available on this computer')
          list = 'old'
          zooms.push({ label: `the region x=${cmd.x} y=${cmd.y} w=${cmd.width} h=${cmd.height}`, frame: z })
          step('done')
          return
        }
        if ('element' in cmd) {
          // The number is the planner's list; the tool looks it up in its latest one. Act only when both mean the same control.
          if (list === 'old' || (await changed())) ending = await readList()
          if (ending || quit.aborted) { step('failed', 'stopped'); return }
          const why = notTheSame(shown, elementsOf(lastText), cmd.element, { pressed, typed })
          if (why) return fail(why)
          if (cmd.verb === 'el_type') typed.add(cmd.element)
        }
        let inputs: ComputerInput[]
        try { inputs = toComputer(cmd, scale, 'element' in cmd ? shown.els.get(cmd.element)?.name : undefined) } catch (e) { return fail(e instanceof Error ? e.message : String(e)) }
        for (const input of inputs) {
          if (actions >= lim.maxActions) { ending = end('limit', `Stopped after ${lim.maxActions} actions.`); step('failed', 'action limit'); return }
          actions++
          // Counted as held before the press runs, so a Stop that lands in the middle of it still lets go. Releasing what was never down is harmless.
          const press = input.action === 'key_down' ? `key:${String(input.text)}` : input.action === 'mouse_down' ? `mouse:${String(input.button ?? 'left')}` : undefined
          const fresh = !!press && !held.has(press)
          if (press) held.add(press)
          const t0 = now()
          list = 'old'
          const r = await until(d.act(input, d.signal), d.signal)
          waited += Math.max(0, now() - t0 - ACT_BUDGET_MS)
          if (r === STOPPED || d.signal.aborted) { step('failed', 'stopped'); return }
          // An error that is no refusal (those come with `end`) says nothing about the input: the click or key may be out and only the picture after it failed. So a press stays held, to be let go.
          const maybe = r.isError && !r.end
          if (press && fresh && !maybe && (r.isError || !RAN.test(r.text))) held.delete(press)
          if (r.end) { ending = ended(r.end); step('failed', r.end.status === 'denied' ? 'denied' : r.end.status === 'blocked' ? 'the owner has the screen' : 'stopped'); return }
          if (ACTION_LIMIT.test(r.text)) { ending = end('limit', firstLine(r.text)); step('failed', 'action limit'); return }
          if (maybe && MUTATING.has(cmd.verb)) mutated = mutatedEver = true
          if (r.isError || !RAN.test(r.text)) return fail(firstLine(r.text) || 'the action failed', maybe)
          if (input.action === 'key_up') held.delete(`key:${String(input.text)}`)
          else if (input.action === 'mouse_up') held.delete(`mouse:${String(input.button ?? 'left')}`)
          // An acting result carries the element list of the screen after it; older numbers are stale either way.
          if (r.text.startsWith('Done: ')) { lastText = r.text; list = 'new' }
          const fb = feedbackOf(r.text)
          if (fb) feedback.push(`after "${confirmedLine(cmd)}": ${fb}`)
        }
        if (MUTATING.has(cmd.verb)) mutated = mutatedEver = true
        if (!TYPING.has(cmd.verb) || ('text' in cmd && cmd.text.includes('\n'))) pressed = true
        confirmed.push(confirmedLine(cmd))
        step('done')
      }

      const stopReading = (): boolean => !!ending || quit.aborted || doneText !== undefined || rejected || over
      let planError: unknown
      const reply = d.plan({ system: systemPrompt({ elements: shown.ids.size > 0 }), context, images, signal })[Symbol.asyncIterator]()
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
        if (!quit.aborted && !turnAc.signal.aborted) planError = e
      } finally {
        turnAc.abort() // the model stops writing once the turn is decided
        void reply.return?.()?.catch(() => undefined)
      }

      if (d.signal.aborted) return stopped()
      if (ending) return ending
      if (quit.aborted && doneText === undefined) return stopped()
      if (planError) {
        const why = planError instanceof Error ? planError.message : String(planError)
        // Plan a turn once more after a model blip, but only when nothing of it ran.
        if (ran === 0 && planFailures++ < 1) { screens.delete(key); await sleep(500, quit); continue }
        return end('error', `The planner model failed: ${why.slice(0, 300)}`)
      }
      if (skipped.length) feedback.push(`These lines did not run: ${skipped.slice(0, 5).map((s) => `"${s}"`).join('; ')}. Look at the new screenshot and plan from there.`)

      if (doneText !== undefined) {
        const summary = doneText || said.at(-1) || 'Done.'
        // `done` is checked against the screen once the run changed something; one refusal, then the planner's word stands (and is reported as unconfirmed).
        // The owner writing does not undo it: it is done, just not checked.
        if (d.verify && mutatedEver && !refusedDone && calls < lim.maxCalls && !quit.aborted) {
          const after = mutated ? await until(d.look(quit)) : frame
          if (d.signal.aborted) return stopped()
          let ok: boolean | undefined | typeof STOPPED
          if (after !== STOPPED && !(after instanceof RunEnd)) { spend(); ok = await until(d.verify(doneText, after, quit).catch(() => undefined)) }
          if (d.signal.aborted) return stopped()
          if (ok === STOPPED) return end('done', summary)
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
      did = rejected || [...verbs].some((v) => v !== 'wait' && v !== 'inspect') ? 'tried' : verbs.has('wait') ? 'waited' : 'looked'
      // The same lines again and again on a screen that keeps moving (an animation) are no progress either. Scrolling on is, and waiting on has its own limit.
      const lines = onlyScrolls || did === 'waited' ? '' : batch.join('\n')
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
