import { useCallback, useEffect, useRef, useState } from 'react'
import type { OfficeSession } from './types'

/** Dirty state + Save for one open Office file. `save` receives the bytes and must create the new version (and throw on failure). */
export function useOfficeSession(o: { fileId?: string; save?: (bytes: Uint8Array) => Promise<void> }) {
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const getBytes = useRef<(() => Promise<Uint8Array>) | null>(null)
  const dirtyRef = useRef(false)
  const set = useCallback((d: boolean) => { dirtyRef.current = d; setDirty(d) }, [])

  // The tab's unsaved dot and the "Discard changes?" prompt on close both listen to wb:dirty (see FileEditor).
  useEffect(() => {
    if (!o.fileId) return
    window.dispatchEvent(new CustomEvent('wb:dirty', { detail: { fileId: o.fileId, dirty } }))
  }, [dirty, o.fileId])
  useEffect(() => () => { if (o.fileId) window.dispatchEvent(new CustomEvent('wb:dirty', { detail: { fileId: o.fileId, dirty: false } })) }, [o.fileId])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  const session: OfficeSession = {
    markDirty: (g) => { getBytes.current = g; setErr(null); if (!dirtyRef.current) set(true) },
    clean: () => { getBytes.current = null; set(false); setErr(null) },
    get dirty() { return dirtyRef.current },
  }
  const save = useCallback(async (): Promise<boolean> => {
    if (!dirtyRef.current || !getBytes.current || !o.save) return false
    setSaving(true); setErr(null)
    try {
      await o.save(await getBytes.current())
      getBytes.current = null; set(false); setSavedAt(Date.now())
      return true
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return false } finally { setSaving(false) }
  }, [o.save, set])
  return { dirty, saving, err, savedAt, session, save, discard: () => { getBytes.current = null; set(false); setErr(null) } }
}
