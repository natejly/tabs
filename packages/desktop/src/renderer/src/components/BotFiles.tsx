import type { Agent, BotFile, Section } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { ACCEPT, checkUpload, displayName, SUPPORTED } from '../lib/uploads'
import { EmptyState, Skeleton } from '../ui'
import { Icon, type IconName } from './icons'

const ICON: Record<string, IconName> = { image: 'image', xlsx: 'sheet', csv: 'sheet' }
const BINARY = new Set(['pdf', 'docx', 'xlsx', 'image', 'other'])
type FileRow = Omit<BotFile, 'text'> & { size: number }
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)

/** The Bot's (or, with `section`, the section's shared) always-available files: list, upload (button or drop), open beside chat. Needs the Files plugin. */
export function BotFiles({ agent, section, onOpen }: { agent?: Agent; section?: Section; onOpen?(): void }) {
  const owner = (section ?? agent)!
  const ownerKind = section ? ('section' as const) : undefined
  const forWhom = section ? `every Bot in ${section.name}` : owner.name
  const { openBeside, subscribeCanvas } = useApp()
  const [files, setFiles] = useState<FileRow[] | null>(null)
  const [over, setOver] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const on = section ? true : !!agent!.plugins?.includes('files')
  const load = useCallback(() => api.files(owner.id).then(setFiles).catch((e) => { setToast(errText(e)); setFiles((f) => f ?? []) }), [owner.id])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t) }, [toast])
  useEffect(() => { if (!on) return; setFiles(null); void load() }, [on, load])
  useEffect(() => (on ? subscribeCanvas(() => void load()) : undefined), [on, subscribeCanvas, load])
  if (!on) return <p className="hint">Turn on the Files plugin to give {owner.name} files that are always available.</p>

  const upload = async (list: FileList | File[]) => {
    for (const f of Array.from(list)) {
      const v = checkUpload(f, { count: 0, total: 0 })
      if (!v.ok) { setToast(`${displayName(f.name)}: ${v.error}`); continue }
      try { await api.uploadFile(owner.id, f, ownerKind) } catch (e) { setToast(`${displayName(f.name)}: ${errText(e)}`) }
    }
    void load()
  }

  return (
    <div className={`stack gap${over ? ' drop-over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void upload(e.dataTransfer.files) }}>
      <div className="row gap">
        <span className="hint grow">Always available to {forWhom}.</span>
        <button type="button" className="btn sm" onClick={() => pick.current?.click()}>Upload</button>
        <input ref={pick} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = '' }} />
      </div>
      {toast && <div className="toast-region" role="alert"><div className="toast">{toast}</div></div>}
      {files === null ? <Skeleton lines={2} /> : files.length === 0 ? (
        <EmptyState title={`No files. Upload or drop ${SUPPORTED.toLowerCase()}.`} />
      ) : (
        <ul className="list compact">
          {files.map((f) => (
            <li key={f.id}><button type="button" className="doc-item" onClick={() => { onOpen?.(); openBeside({ type: 'file', id: f.id, title: f.name, version: f.version, kind: f.kind }, agent?.id) }}>
              <span className="truncate item-title row gap"><Icon name={ICON[f.kind] ?? 'file'} size={13} />{displayName(f.name)}{BINARY.has(f.kind) && <span className="badge">{f.kind}</span>}{f.delivered && <span className="badge ok">Delivered</span>}</span>
              <span className="hint tnum">{kb(f.size)}{BINARY.has(f.kind) ? '' : ` · v${f.version}`}{f.delivered ? ` · delivered ${new Date(f.delivered).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  )
}
