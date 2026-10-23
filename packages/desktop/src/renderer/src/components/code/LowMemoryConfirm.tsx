import { useCallback, useState, type ReactNode } from 'react'
import type { CodeNeedsConfirm } from '@boathouse/protocol'
import { startConfirmed } from '../../lib/code/confirm'
import { Modal } from '../../ui'

/** `run(fn)` starts or resumes a session; below 20% free memory it shows `dialog` and resends with confirm=true only when the owner agrees. */
export function useLowMemoryConfirm(): { run<T>(fn: (confirm: boolean) => Promise<T | CodeNeedsConfirm>): Promise<T | undefined>; dialog: ReactNode } {
  const [ask, setAsk] = useState<{ pct: number; done(ok: boolean): void } | null>(null)
  const run = useCallback(<T,>(fn: (confirm: boolean) => Promise<T | CodeNeedsConfirm>) => startConfirmed(fn, (pct) => new Promise<boolean>((res) => setAsk({ pct, done: (ok) => { setAsk(null); res(ok) } }))), [])
  const dialog = ask && (
    <Modal title="Low memory" onClose={() => ask.done(false)} footer={
      <>
        <button type="button" className="btn ghost" onClick={() => ask.done(false)}>Cancel</button>
        <button type="button" className="btn primary" autoFocus onClick={() => ask.done(true)}>Start anyway</button>
      </>
    }>
      <p>Only {ask.pct}% of this Mac's memory is free. A coding session may slow other apps down. Start it anyway?</p>
    </Modal>
  )
  return { run, dialog }
}
