import type { Ctx } from '../../ctx.js'

/** After the owner lets go, the Bot waits this long before acting again. */
export const HANDBACK_GRACE_MS = 10_000

/**
 * Who holds the screen. Control is explicit: the owner turns it on (`POST /display/control`), the Bot is refused while it is on and for
 * a grace period after, and it is released when the last viewer window closes. Per server process, not persisted: a restart hands the screen back.
 */
export class Control {
  now = () => Date.now()
  private on = new Set<string>()
  private ended = new Map<string, number>()
  private took = new Map<string, { at: number; seq: number }>()
  private acted = new Map<string, number>()
  private seq = 0
  start(id: string): void { this.on.add(id); this.ended.delete(id); this.took.set(id, { at: this.now(), seq: ++this.seq }) }
  stop(id: string): boolean {
    if (!this.on.delete(id)) return false
    this.ended.set(id, this.now())
    return true
  }
  /** The owner's input reaches the box (the RFB filter asks this). */
  active(id: string): boolean { return this.on.has(id) }
  /** The Bot must not act. */
  blocksBot(id: string): boolean {
    const e = this.ended.get(id)
    return this.on.has(id) || (e !== undefined && this.now() - e < HANDBACK_GRACE_MS)
  }
  botActed(id: string): void { this.acted.set(id, ++this.seq) }
  /** When the owner took the screen, until the Bot acts again (so its next turn is told to look first). */
  takenSinceAction(id: string): number | undefined {
    const t = this.took.get(id)
    return t && t.seq > (this.acted.get(id) ?? 0) ? t.at : undefined
  }
}

const per = new WeakMap<Ctx, Control>()
export const controlFor = (ctx: Ctx): Control => per.get(ctx) ?? per.set(ctx, new Control()).get(ctx)!
