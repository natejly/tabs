// Stuck detection that corrects before it stops: note, then block, then halt. All thresholds live here.
export const STUCK = {
  /** Consecutive rounds with the same call: run it with a corrective note / do not run it / halt the run. */
  repeatNote: 2, repeatBlock: 3, repeatHalt: 5,
  /** Two calls alternating A/B this many cycles: one note, then halt if it continues. */
  altCycles: 3,
  /** Rounds that call one tool in a run: corrective note / halt. */
  capNote: 40, capHalt: 60, // floors: a run allowed more rounds than capHalt scales both up (plan's maxRounds), so one tool used every round never trips the cap before the round limit does
}

export type StuckKind = 'repeat' | 'alternate' | 'per_tool_cap'
export interface RoundCall { name: string; sig: string; poll: boolean }
export interface CallPlan { block?: boolean; /** Append this kind's note after the call ran. */ note?: StuckKind; /** Repeat note applies only if the result is unchanged. */ repeatCheck?: boolean }

export const NOTES: Record<StuckKind, string> = {
  repeat: "You've made this exact call twice in a row with the same result. Change the input or approach, or tell the owner what's blocking you.",
  alternate: "You've been alternating between the same two calls without progress. Change your approach, or tell the owner what's blocking you.",
  per_tool_cap: `You've called this tool many times in this run. Step back: change your approach, or tell the owner what's blocking you.`,
}
export const BLOCKED = 'Not run: identical to your last two calls. Try something different.'

/** Per-run state for the ladder. Streaks count consecutive ROUNDS containing a call, so identical calls inside one parallel round are one occurrence. */
export class StuckTracker {
  private streaks = new Map<string, number>()
  private lastResult = new Map<string, string>()
  private perTool = new Map<string, number>()
  private seq: (string | null)[] = []
  private altNoted = false

  plan(calls: RoundCall[], maxRounds = 0): { halt?: { kind: StuckKind; tool: string }; calls: CallPlan[] } {
    const next = new Map<string, number>()
    for (const c of calls) if (!c.poll && !next.has(c.sig)) next.set(c.sig, (this.streaks.get(c.sig) ?? 0) + 1)
    this.streaks = next
    for (const n of new Set(calls.map((c) => c.name))) this.perTool.set(n, (this.perTool.get(n) ?? 0) + 1) // a round counts once per tool: five parallel reads are one step

    // A round counts for alternation only when it is one non-poll call (parallel rounds and polls break the pattern).
    const uniq = new Set(calls.map((c) => c.sig))
    this.seq.push(uniq.size === 1 && calls.every((c) => !c.poll) ? calls[0]!.sig : null)
    const n = STUCK.altCycles * 2
    const tail = this.seq.slice(-n)
    const alt = tail.length === n && !!tail[0] && tail[0] !== tail[1] && tail.every((x, i) => x === tail[i % 2])
    const altHalt = alt && this.altNoted
    const altNote = alt && !this.altNoted
    this.altNoted = alt

    const capHalt = Math.max(STUCK.capHalt, maxRounds), capNote = capHalt - (STUCK.capHalt - STUCK.capNote)
    const rep = calls.find((c) => !c.poll && next.get(c.sig)! >= STUCK.repeatHalt)
    if (rep) return { halt: { kind: 'repeat', tool: rep.name }, calls: [] }
    const cap = calls.find((c) => this.perTool.get(c.name)! >= capHalt)
    if (cap) return { halt: { kind: 'per_tool_cap', tool: cap.name }, calls: [] }
    if (altHalt) return { halt: { kind: 'alternate', tool: calls[0]!.name }, calls: [] }

    return {
      calls: calls.map((c) => {
        if (!c.poll) {
          const s = next.get(c.sig)!
          if (s >= STUCK.repeatBlock) return { block: true }
          if (s === STUCK.repeatNote) return { repeatCheck: true }
        }
        if (this.perTool.get(c.name) === capNote) return { note: 'per_tool_cap' as const }
        if (altNote) return { note: 'alternate' as const }
        return {}
      }),
    }
  }

  /** After a call ran: true when its result equals the last run of the same call. A changed result means the world moved on, so the streak restarts. */
  settle(sig: string, result: string): boolean {
    const same = this.lastResult.get(sig) === result
    this.lastResult.set(sig, result)
    if (!same) this.streaks.set(sig, 1)
    return same
  }
}
