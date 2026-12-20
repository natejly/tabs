import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import { api, errText } from '../../api'
import { askConfirm, Button, Skeleton } from '../../ui'
import { useOfficeSession } from './session'
import type { OfficeKind, OfficeProps } from './types'
import { t } from '../../../../shared/i18n'

/** The viewer registry for Office kinds: FileViewer asks here, so every surface that opens a file (Library, side by side, chat attachments, agent file cards) gets the same viewer. */
const VIEWERS: Record<OfficeKind, ReturnType<typeof lazy<ComponentType<OfficeProps>>>> = {
  xlsx: lazy(() => import('./SheetEditor')),
  docx: lazy(() => import('./DocxViewer')),
  pptx: lazy(() => import('./PptxViewer')),
}
export const isOfficeKind = (k: string): k is OfficeKind => k === 'docx' || k === 'xlsx' || k === 'pptx'

let info: Promise<{ soffice: boolean }> | undefined
const officeInfo = () => (info ??= api.officeInfo().catch(() => ({ soffice: false })))

const digest = async (b: ArrayBuffer | Uint8Array) => { const d = await crypto.subtle.digest('SHA-1', b as BufferSource); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('') }
const canOpenExternal = () => typeof window !== 'undefined' && typeof window.desktop?.openOfficeCopy === 'function'

export interface OfficeViewProps {
  kind: OfficeKind
  name: string
  /** Library file id; absent for a composer attachment (view only until copied to the Library). */
  fileId?: string
  version?: number
  load(): Promise<ArrayBuffer>
  pdf?(): Promise<ArrayBuffer>
  /** The header slot (FileViewer's) the status and Save portal into. */
  bar: HTMLElement | null
  /** Attachments: copy to the Library, then the file is editable under the returned id and version. */
  saveCopy?(): Promise<{ id: string; version: number }>
  /** The Library file changed (we saved, or someone else did): FileViewer reloads its row. */
  onSaved?(): void
}

/** Wraps an Office viewer with the shared edit chrome: dirty dot, Save (Cmd/Ctrl+S), the "changed elsewhere" notice and "Save a copy to Library" for attachments. */
export function OfficeView(p: OfficeViewProps) {
  const [copy, setCopy] = useState<{ id: string; version: number } | null>(null)
  const [pdfOk, setPdfOk] = useState<boolean | null>(null)
  const [shown, setShown] = useState(p.version) // the version on screen; moves only while there are no unsaved edits
  const [elsewhere, setElsewhere] = useState(false)
  const [copyErr, setCopyErr] = useState<string | null>(null)
  const fileId = p.fileId ?? copy?.id
  const baseVersion = useRef(p.version ?? copy?.version ?? 0)
  const mine = useRef(false) // a save of ours is landing: its version bump is not "elsewhere"
  useEffect(() => { void officeInfo().then((i) => setPdfOk(i.soffice)) }, [])

  const save = useCallback(async (bytes: Uint8Array) => {
    if (!fileId) throw new Error('Save a copy to the Library first')
    mine.current = true
    try {
      const next = await api.saveOffice(fileId, baseVersion.current, bytes)
      baseVersion.current = next.version
      setShown(next.version)
      setElsewhere(false)
      p.onSaved?.()
    } catch (e) {
      mine.current = false
      throw new Error((e as { status?: number }).status === 409 ? 'This file changed since you opened it. Reload to see the latest, then redo your edit.' : errText(e))
    }
  }, [fileId, p.onSaved]) // eslint-disable-line react-hooks/exhaustive-deps
  const s = useOfficeSession({ fileId, save: fileId ? save : undefined })

  useEffect(() => {
    if (p.version === undefined) return
    if (mine.current && p.version === baseVersion.current) { mine.current = false; return }
    if (p.version === baseVersion.current) return
    if (s.dirty) setElsewhere(true) // never replace unsaved edits
    else { baseVersion.current = p.version; setShown(p.version); setElsewhere(false) }
  }, [p.version]) // eslint-disable-line react-hooks/exhaustive-deps

  const editable = !!fileId

  // "Open in default app": a private copy is opened in the OS handler; its saves come back as new Library versions.
  const ext = useRef<string | null>(null)
  const extHash = useRef('') // the bytes the copy was opened with, or last imported: a rewrite of the same bytes is not an edit
  const [note, setNote] = useState<{ text: string; err?: boolean } | null>(null)
  const [external, setExternal] = useState<Uint8Array | null>(null) // the default app saved while there were unsaved in-app edits
  const saveRef = useRef(save); saveRef.current = save
  const importExternal = useCallback(async (bytes: Uint8Array) => {
    try {
      await saveRef.current(bytes)
      extHash.current = await digest(bytes)
      s.discard(); setReloads((n) => n + 1); setNote({ text: 'Updated from your default app' })
    } catch (e) { setNote({ text: errText(e), err: true }) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const importRef = useRef(importExternal); importRef.current = importExternal
  useEffect(() => {
    if (!canOpenExternal() || !window.desktop.onOfficeChanged) return
    const off = window.desktop.onOfficeChanged((e) => {
      if (e.id !== ext.current) return
      void (async () => {
        const bytes = await window.desktop.readOfficeCopy(e.id)
        if (!bytes || (await digest(bytes)) === extHash.current) return
        if (dirtyNow.current) setExternal(bytes)
        else await importRef.current(bytes)
      })().catch((er) => setNote({ text: errText(er), err: true }))
    })
    return () => { off?.(); const id = ext.current; ext.current = null; if (id) void window.desktop.closeOfficeCopy(id).catch(() => {}) }
  }, [])
  const dirtyNow = useRef(false); dirtyNow.current = s.dirty
  const openExternal = async () => {
    setNote(null)
    try {
      if (s.dirty) {
        if (!(await askConfirm({ title: t('Save your changes first?'), body: 'The default app opens the saved file, so your unsaved edits would not be in it.', confirmLabel: t('Save and open') }))) return
        if (!(await s.save())) return
      }
      let id = fileId
      if (!id) { if (!p.saveCopy) return; const c = await p.saveCopy(); baseVersion.current = c.version; setCopy(c); setShown(c.version); id = c.id }
      const bytes = await p.load()
      const prev = ext.current
      if (prev) { ext.current = null; void window.desktop.closeOfficeCopy(prev).catch(() => {}) }
      const r = await window.desktop.openOfficeCopy(p.name, new Uint8Array(bytes))
      if ('error' in r) return setNote({ text: r.error, err: true })
      extHash.current = await digest(bytes); ext.current = r.id
      setNote({ text: 'Opened in your default app. Saves there come back here as new versions.' })
    } catch (e) { setNote({ text: errText(e), err: true }) }
  }
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === 'KeyS') { e.preventDefault(); e.stopPropagation(); void s.save() }
  }
  const reload = () => { s.discard(); baseVersion.current = p.version ?? baseVersion.current; setShown(p.version); setElsewhere(false); setReloads((n) => n + 1) }
  const [reloads, setReloads] = useState(0)
  const doCopy = async () => {
    setCopyErr(null)
    try { const c = await p.saveCopy!(); baseVersion.current = c.version; setCopy(c); setShown(c.version) } catch (e) { setCopyErr(errText(e)) }
  }

  const status = s.saving ? 'Saving…' : s.err ? s.err : s.dirty ? 'Unsaved changes' : s.savedAt ? 'Saved as a new version' : editable ? '' : ''
  const bits = <>
    {note && <span className={`hint vh-status${note.err ? ' unsaved' : ''}`} role="status" title={note.text}>{note.text}</span>}
    {canOpenExternal() && (editable || p.saveCopy) && <Button type="button" size="sm" onClick={() => void openExternal()}>{t('Open in default app')}</Button>}
    {status && <span className={`hint tnum vh-status${s.dirty || s.err ? ' unsaved' : ''}`} role="status" aria-live="polite" title={s.err ?? undefined}>{status}</span>}
    {editable && s.dirty && <Button type="button" size="sm" variant="primary" onClick={() => void s.save()} disabled={s.saving} aria-label={t('Save')}>{t('Save')}</Button>}
    {p.saveCopy && !fileId && <Button type="button" size="sm" onClick={() => void doCopy()}>{t('Save a copy to Library to edit')}</Button>}
  </>
  const Viewer = VIEWERS[p.kind]
  return (
    <div className="office-view" onKeyDown={onKey} data-dirty={s.dirty ? '1' : '0'}>
      {p.bar && createPortal(bits, p.bar)}
      {elsewhere && (
        <div className="editor-conflict" role="alert">
          <div className="row gap"><strong className="grow">{t('This file changed elsewhere. Saving would overwrite it.')}</strong><Button type="button" size="sm" variant="primary" onClick={reload}>{t('Reload (discard my edits)')}</Button></div>
        </div>
      )}
      {external && (
        <div className="editor-conflict" role="alert">
          <div className="row gap"><strong className="grow">{t('Your default app saved this file, and you have unsaved edits here.')}</strong>
            <Button type="button" size="sm" onClick={() => setExternal(null)}>{t('Keep mine')}</Button>
            <Button type="button" size="sm" variant="primary" onClick={() => { const b = external; setExternal(null); void importExternal(b) }}>{t('Use the external edit (discard mine)')}</Button></div>
        </div>
      )}
      {copyErr && <div className="viewer-err error-text" role="alert">{copyErr}</div>}
      <Suspense fallback={<Skeleton lines={6} />}>
        <Viewer key={`${shown}:${reloads}:${fileId ?? ''}`} name={p.name} kind={p.kind} load={p.load} editable={editable} session={s.session} pdf={pdfOk ? p.pdf : undefined} exact={pdfOk === null ? 'checking' : pdfOk && p.pdf ? 'ready' : 'none'} fileId={fileId} version={shown} />
      </Suspense>
    </div>
  )
}
