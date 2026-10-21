import type { Agent, BotFile, Section } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { EmptyState, Skeleton } from '../ui'

const FILE_EXT = /\.(md|txt|csv|json)$/i
type FileRow = Omit<BotFile, 'text'> & { size: number }
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)

/** The Bot's (or, with `section`, the section's shared) always-available files: list, upload (button or drop), open beside chat. Needs the Files plugin. */
export function BotFiles({ agent, section, onOpen }: { agent?: Agent; section?: Section; onOpen?(): void }) {
  const owner = (section ?? agent)!
  const ownerKind = section ? ('section' as const) : undefined
  const forWhom = section ? `every Bot in ${section.name}` : owner.name
  const { openBeside, subscribeCanvas } = useApp()
  const [files, setFiles] = useState<FileRow[] | null>(null)
  const [over, setOver] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const on = section ? true : !!agent!.plugins?.includes('files')
  const load = useCallback(() => api.files(owner.id).then(setFiles).catch((e) => { setErr(errText(e)); setFiles((f) => f ?? []) }), [owner.id])
  useEffect(() => { if (!on) return; setFiles(null); void load() }, [on, load])
  useEffect(() => (on ? subscribeCanvas(() => void load()) : undefined), [on, subscribeCanvas, load])
  if (!on) return <p className="hint">Turn on the Files plugin to give {owner.name} files that are always available.</p>

  const upload = async (list: FileList | File[]) => {
    setErr(null)
    for (const f of Array.from(list)) {
      try {
        if (!FILE_EXT.test(f.name)) throw new Error('Only text files (md, txt, csv, json) for now.')
        await api.uploadFile(owner.id, f.name, await f.text(), ownerKind)
      } catch (e) { setErr(errText(e)) }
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
        <input ref={pick} type="file" multiple hidden accept=".md,.txt,.csv,.json" onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = '' }} />
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {files === null ? <Skeleton lines={2} /> : files.length === 0 ? (
        <EmptyState title="No files. Upload or drop md, txt, csv or json." />
      ) : (
        <ul className="list compact">
          {files.map((f) => (
            <li key={f.id}><button type="button" className="doc-item" onClick={() => { onOpen?.(); openBeside({ type: 'file', id: f.id, title: f.name, version: f.version }, agent?.id) }}>
              <span className="truncate item-title">{f.name}</span><span className="hint tnum">{kb(f.size)} · v{f.version}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  )
}
