import { useSyncExternalStore } from 'react'

/** Owner messages sent while the Bot works, by message id: "steered" folds into the running turn, "queued" waits for it. The chip clears once the Bot answers (see `pendingSendMode`); a queued bubble's muting is the entry's own `queued` flag, not this. */
export type SendMode = 'steered' | 'queued'
const modes = new Map<string, SendMode>()
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

export function markSend(id: string, mode: SendMode): void { if (modes.get(id) !== mode) { modes.set(id, mode); emit() } }
export function clearSend(id: string): void { if (modes.delete(id)) emit() }

/** The chip to show on a user bubble: only while no Bot reply follows it in the transcript. */
export function pendingSendMode(mode: SendMode | undefined, answered: boolean): SendMode | undefined { return answered ? undefined : mode }

/** The chip's words, from what the server did (its reply mode and the entry's flags), never a client guess. A Stop's "Not sent" wins; no chip until the server has answered (nothing shows while steering is in progress). */
export function sendChipText(o: { unsent?: boolean; mode?: SendMode; read?: boolean; answered: boolean }): string | undefined {
  if (o.unsent) return 'Not sent'
  // A steer is labelled: waiting until the server marks it `read`, then plain "Steer" (the Bot's next reply can be a long tool away). `answered` stands in on a server that does not send `read`. Queued has no words: the bubble is muted instead (see `isQueuedSend`).
  return o.mode === 'steered' ? (o.read || o.answered ? 'Steer' : 'Steer \u00b7 waiting to be read') : undefined
}

/** A queued message no turn has taken up yet: only its own bubble renders muted. The server sets `queued` on that entry when it holds the message behind a running turn and clears it when a turn takes it up (so a reply to an earlier message never clears it, and merged messages clear together). A Stop's "Not sent" wins. */
export function isQueuedSend(o: { unsent?: boolean; queued?: boolean }): boolean { return !o.unsent && !!o.queued }

/** The bubble renders muted and marked Queued: held behind the turn (`queued`), waiting for the running turn to read it (`steering`, set the moment it is routed), or sent while the Bot was busy and not stored yet (`pending`). A failed or unsent one is not waiting. */
export function isWaitingSend(o: { unsent?: boolean; queued?: boolean; steering?: boolean; pending?: boolean; failed?: boolean }): boolean { return !o.unsent && !o.failed && (!!o.queued || !!o.steering || !!o.pending) }

/** A finished Bot reply follows this message. Not while the server still marks it `steering` (text of the running turn is about something else), and a steer acknowledgement (`ack`) never counts: both come before the model reads it. */
export function answeredAfter(entries: readonly { entryId: string; body: { kind: string; streaming?: boolean; ack?: boolean; steering?: boolean } }[], id: string): boolean {
  const i = entries.findIndex((e) => e.entryId === id)
  return i >= 0 && !entries[i]!.body.steering && entries.slice(i + 1).some((e) => e.body.kind === 'assistant_text' && !e.body.streaming && !e.body.ack)
}

export function useSendMode(id: string): SendMode | undefined {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => modes.get(id))
}
