import { useEffect, useRef } from 'react'
import { stemLength } from '../lib/libraryNaming'

/**
 * A name field that edits in place: focused with the base name selected (the extension stays out of the selection, like Finder).
 * Enter or blur confirms, Esc cancels. `onCommit` answers false when the name is refused: the field stays and keeps focus.
 */
export function InlineName({ value, label, onCommit, onCancel }: { value: string; label: string; onCommit(typed: string): boolean | Promise<boolean>; onCancel(): void }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => { const el = ref.current; if (!el) return; el.focus(); el.setSelectionRange(0, stemLength(value)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const finish = async (ok: boolean) => {
    if (done.current) return
    done.current = true
    if (!ok) return onCancel()
    if (!(await onCommit(ref.current?.value ?? value))) { done.current = false; ref.current?.focus() }
  }
  return (
    <input ref={ref} className="input lib-inline-name" aria-label={label} defaultValue={value} spellCheck={false}
      onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation() // the row's own keys (arrows, Space, Delete) must not fire while typing
        if (e.key === 'Enter') { e.preventDefault(); void finish(true) } else if (e.key === 'Escape') { e.preventDefault(); void finish(false) }
      }}
      onBlur={() => void finish(true)} />
  )
}
