import { useState, type ReactNode } from 'react'
import { errText } from '../../api'
import { passwordNeeded } from '../../lib/inspect'
import { PasswordPrompt } from './PasswordPrompt'

/** Asks for a password, runs `run` with it, and shows `children` once it works. A wrong password asks again; any other failure is shown as is. The password is not kept after the call. */
export function Unlock<T>({ run, children }: { run(password: string): Promise<T>; children(value: T): ReactNode }) {
  const [value, setValue] = useState<{ v: T } | null>(null), [incorrect, setIncorrect] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  if (value) return <>{children(value.v)}</>
  return (
    <>
      {err && <div className="viewer-err error-text" role="alert">{err}</div>}
      <PasswordPrompt incorrect={incorrect} busy={busy} onSubmit={(pw) => {
        setBusy(true); setErr(null)
        run(pw).then((v) => setValue({ v })).catch((e) => { if (passwordNeeded(e)) setIncorrect(true); else setErr(errText(e)) }).finally(() => setBusy(false))
      }} />
    </>
  )
}
