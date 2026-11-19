/**
 * Safety net for the short end-of-turn hold: if the owner speaks again after a turn was sent but before any reply audio
 * played, the earlier text was only the first half of their thought. The caller cancels the in-flight turn; the next
 * utterance is sent as one (`merge`). Once audio has played, speaking is an ordinary barge-in and this stays out of it.
 */
export function createContinuation() {
  let pending: string | null = null // sent, no audio yet
  let carry = ''
  return {
    /** A turn with this text was sent. */
    sent(text: string): void { pending = text },
    /** Reply audio started, or the turn ended without any: too late (or nothing left) to merge. */
    settled(): void { pending = null },
    /** The owner started speaking. True when the in-flight turn must be cancelled and its text carried. */
    speech(): boolean {
      if (pending === null) return false
      carry = pending
      pending = null
      return true
    },
    /** The text to send for this utterance: carried text first. Empty `text` returns just the carry. Clears it. */
    merge(text: string): string {
      const t = [carry, text.trim()].filter(Boolean).join(' ')
      carry = ''
      return t
    },
    get carrying(): boolean { return carry !== '' },
  }
}
