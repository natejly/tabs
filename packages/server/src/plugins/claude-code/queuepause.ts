import type { Block as MsgBlock } from './attachmap.js'
import type { HeldMsg, Rec } from './store.js'

/** An owner message handed to the CLI's own queue and not yet taken into a turn. */
export type CliEntry = { uuid: string; text: string; seq?: number; msg: HeldMsg; blocks?: MsgBlock[] }

/** Saved with the record: the CLI's queue dies with its process, and a server restart must not lose those words. */
export function mirrorCli(s: Rec, inCli: readonly CliEntry[] | undefined): void {
  if (inCli?.length) s.cliQueue = inCli.map((e) => ({ ...e.msg, ...(e.seq !== undefined ? { seq: e.seq } : {}) }))
  else delete s.cliQueue
}

const bySeq = (a: HeldMsg, b: HeldMsg): number => (a.seq !== undefined && b.seq !== undefined ? a.seq - b.seq : 0)

/** Back into the server's own queue, in the order sent. */
export function intoHeld(s: Rec, msgs: HeldMsg[]): void {
  if (msgs.length) s.held = [...(s.held ?? []), ...msgs].sort(bySeq)
}

/**
 * Stop: the CLI would run its queue as the next turn, so each message is taken back first. The cancel requests are written at once (before the interrupt the caller sends next).
 * Only a message the CLI says it still had is taken back, so nothing goes twice; one it cannot cancel stays with it.
 */
export function pullFromCli(s: Rec, inCli: CliEntry[] | undefined, cancel: ((uuid: string) => Promise<boolean>) | undefined, moved: (e: CliEntry, msg: HeldMsg) => void): Promise<void> {
  if (!inCli?.length || !cancel) return Promise.resolve()
  return Promise.all(inCli.map(async (e) => {
    let ok = false
    try { ok = (await cancel(e.uuid)) === true } catch { /* the process is going away: dropInCli marks it */ }
    const at = inCli.indexOf(e) // the CLI's echo may have taken it while we waited
    if (!ok || at < 0) return
    inCli.splice(at, 1)
    const msg = { ...e.msg, ...(e.seq !== undefined ? { seq: e.seq } : {}) }
    intoHeld(s, [msg])
    mirrorCli(s, inCli)
    moved(e, msg)
  })).then(() => {})
}
