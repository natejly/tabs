import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'

/** After the owner lets go, the Bot waits this long before acting again. */
export const HANDBACK_GRACE_MS = 10_000
export const NOTE_MAX = 500

/** An owner who never answers must not hold the Bot (and its routine) forever. */
export const HANDOFF_TIMEOUT_MS = 30 * 60_000

export type HandoffEnd = { kind: 'handback'; note?: string } | { kind: 'cancel' } | { kind: 'timeout' }

/**
 * Who holds the screen. Control is explicit: the owner turns it on (`POST /display/control`), the Bot is refused while it is on and for
 * a grace period after, and it is released when the last viewer window closes. Per server process, not persisted: a restart hands the screen back.
 */
export class Control {
  now = () => Date.now()
  /** Idle expiry for an owner hold that has no live viewer socket; unset = never (a browser tab take-over has no timeout). Tests set it. */
  constructor(public idleMs?: number, public onLapse?: (id: string) => void) {}
  private touched = new Map<string, number>()
  private pins = new Map<string, number>()
  private on = new Set<string>()
  private ended = new Map<string, number>()
  private took = new Map<string, { at: number; seq: number }>()
  private acted = new Map<string, number>()
  private notes = new Map<string, string>()
  private epochs = new Map<string, number>()
  /** A `request_handoff` is waiting. The Bot is paused even before the owner takes the screen. */
  private held = new Set<string>()
  private waiting = new Map<string, (r: HandoffEnd) => void>()
  private seq = 0

  private bump(id: string): void { this.epochs.set(id, (this.epochs.get(id) ?? 0) + 1) }

  start(id: string): void {
    this.on.add(id)
    this.ended.delete(id)
    this.notes.delete(id)
    this.took.set(id, { at: this.now(), seq: ++this.seq })
    this.touched.set(id, this.now())
    this.bump(id)
  }

  /** `note` is the owner's optional line for the Bot's next turn. It is not a keystroke log. */
  stop(id: string, note?: string): boolean {
    const was = this.on.delete(id)
    if (!was) return false
    this.bump(id)
    const text = note?.trim().slice(0, NOTE_MAX)
    // A bare handback keeps the grace period (the owner may still be on the mouse). A note is "go on with this": the Bot may act at once,
    // otherwise its first screenshot after resuming was refused with "the owner is controlling the screen" and it stopped.
    if (text) { this.notes.set(id, text); this.ended.delete(id) } else this.ended.set(id, this.now())
    this.settle(id, { kind: 'handback', ...(text ? { note: text } : {}) })
    return true
  }

  /** Owner input or a frame request: the hold is alive. */
  touch(id: string): void { if (this.on.has(id)) this.touched.set(id, this.now()) }
  /** A live viewer socket holds the screen open (it has its own idle close); returns the release. */
  pin(id: string): () => void {
    this.pins.set(id, (this.pins.get(id) ?? 0) + 1)
    return () => { this.pins.set(id, (this.pins.get(id) ?? 1) - 1); this.touch(id) }
  }
  /** A phone that died in control (plain HTTP, no socket to close) would block the Bot until a restart: let go like a hand-back. Checked lazily. */
  private lapse(id: string): void {
    if (!this.idleMs || !this.on.has(id) || this.pins.get(id) || this.now() - (this.touched.get(id) ?? 0) < this.idleMs) return
    this.stop(id)
    this.onLapse?.(id)
  }

  /** The owner's input reaches the box (the RFB filter asks this). */
  active(id: string): boolean { this.lapse(id); return this.on.has(id) }
  /** Bumps on take and on handback, so a screenshot that overlaps either is dropped. */
  epoch(id: string): number { return this.epochs.get(id) ?? 0 }
  handoffPending(id: string): boolean { return this.held.has(id) }
  /** A `request_handoff` call is paused waiting for the handback (it gets the note itself). */
  awaitingHandback(id: string): boolean { return this.waiting.has(id) }
  /** The note from the last handback, until the Bot acts again. */
  noteFor(id: string): string | undefined {
    return this.takenSinceAction(id) !== undefined ? this.notes.get(id) : undefined
  }

  /** The Bot must not act. */
  blocksBot(id: string): boolean {
    this.lapse(id)
    const e = this.ended.get(id)
    return this.on.has(id) || this.held.has(id) || (e !== undefined && this.now() - e < HANDBACK_GRACE_MS)
  }

  botActed(id: string): void { this.acted.set(id, ++this.seq) }

  /** When the owner took the screen, until the Bot acts again (so its next turn is told to look first). */
  takenSinceAction(id: string): number | undefined {
    const t = this.took.get(id)
    return t && t.seq > (this.acted.get(id) ?? 0) ? t.at : undefined
  }

  /** Pauses the Bot until handback or cancel. One wait per Bot. */
  waitHandoff(id: string, signal: AbortSignal, timeoutMs = HANDOFF_TIMEOUT_MS): Promise<HandoffEnd> {
    if (this.held.has(id)) return Promise.resolve({ kind: 'cancel' })
    this.held.add(id)
    return new Promise((resolve) => {
      let done = false
      const finish = (r: HandoffEnd) => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.held.delete(id)
        this.waiting.delete(id)
        signal.removeEventListener('abort', onAbort)
        resolve(r)
      }
      const onAbort = () => {
        finish({ kind: 'cancel' })
        if (this.on.has(id)) this.stop(id)
      }
      const timer = setTimeout(() => { finish({ kind: 'timeout' }); if (this.on.has(id)) this.stop(id) }, timeoutMs)
      this.waiting.set(id, finish)
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort)
    })
  }

  /** The owner declined the card. Releases the screen if they had already taken it. */
  cancelHandoff(id: string): boolean {
    const finish = this.waiting.get(id)
    if (!finish && !this.held.has(id)) return false
    this.waiting.delete(id)
    finish?.({ kind: 'cancel' })
    if (this.on.has(id)) this.stop(id)
    this.held.delete(id)
    return true
  }

  private settle(id: string, r: HandoffEnd): void {
    const finish = this.waiting.get(id)
    this.waiting.delete(id)
    finish?.(r)
  }
}

const per = new CtxWeakMap<Control>()
/** A few minutes: longer than a phone owner pausing to read a page, short enough that a dead phone does not strand the Bot. */
export const OWNER_IDLE_MS = 5 * 60_000
export const controlFor = (ctx: Ctx): Control => per.get(ctx) ?? per.set(ctx, new Control(OWNER_IDLE_MS, (id) => ctx.audit.log('display_control', id, { agentId: id, on: false, reason: 'idle' }))).get(ctx)!
