/** Codex's ReasoningEffort has no `max`; Boathouse's top effort is Codex's `xhigh`. */
export const codexEffort = (e: string | undefined): string | undefined => (e === 'max' ? 'xhigh' : e)

/** A model or effort switch waiting for the next `turn/start` (app-server keeps it on the thread for the turns after). */
export class TurnConfig {
  private next: { model?: string; effort?: string; serviceTier?: string }
  constructor(effort?: string) { this.next = effort ? { effort: codexEffort(effort)! } : {} }
  set(c: { model?: string; effort?: string; serviceTier?: string }): void { this.next = { ...this.next, ...(c.model ? { model: c.model } : {}), ...(c.serviceTier ? { serviceTier: c.serviceTier } : {}), ...(c.effort ? { effort: codexEffort(c.effort)! } : {}) } }
  take(): { model?: string; effort?: string; serviceTier?: string } { const n = this.next; this.next = {}; return n }
}
