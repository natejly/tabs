import { libraryUploadError } from '@boathouse/protocol'
import { api, errText } from '../api'

export interface Job { id: string; botId: string; name: string; size: number; progress: number; status: 'up' | 'done' | 'err'; error?: string; file?: File; fileId?: string; /** Library folder it goes into (List mode, inside a folder); absent = top level. */ folder?: string }
type Listener = () => void

let jobs: Job[] = []
let fresh: string[] = [] // ids of files that just landed, for the brief highlight
const subs = new Set<Listener>()
const emit = () => { for (const l of subs) l() }
const patch = (id: string, p: Partial<Job>) => { jobs = jobs.map((j) => (j.id === id ? { ...j, ...p } : j)); emit() }
let running = 0
const LIMIT = 3

export const uploadJobs = (): readonly Job[] => jobs
export const freshIds = (): readonly string[] => fresh
export const subscribeUploads = (l: Listener): (() => void) => { subs.add(l); return () => { subs.delete(l) } }
export const dismissJob = (id: string): void => { jobs = jobs.filter((j) => j.id !== id); emit() }
export const clearDone = (): void => { jobs = jobs.filter((j) => j.status !== 'done'); emit() }

function pump(): void {
  for (const j of jobs) {
    if (running >= LIMIT) return
    if (j.status !== 'up' || !j.file) continue
    const file = j.file
    patch(j.id, { progress: 0, file: undefined })
    running++
    api.uploadFile(j.botId, file, undefined, j.folder, (f) => patch(j.id, { progress: f }))
      .then((row) => {
        patch(j.id, { status: 'done', progress: 1, fileId: row.id })
        fresh = [...fresh, row.id]; emit()
        setTimeout(() => { fresh = fresh.filter((x) => x !== row.id); emit() }, 2600)
        setTimeout(() => dismissJob(j.id), 4000) // successes tidy themselves; failures stay until dismissed
      })
      .catch((e) => patch(j.id, { status: 'err', error: errText(e), file }))
      .finally(() => { running--; pump() })
  }
}

/** Queue files for one Bot's library. A file the app already knows it can't take fails at once with the reason (no Retry: it would fail again). */
export function enqueueUploads(botId: string, list: Iterable<File>, folder?: string): void {
  for (const file of list) {
    const id = crypto.randomUUID()
    const why = libraryUploadError(file.name, file.size)
    if (why) jobs = [...jobs, { id, botId, name: file.name, size: file.size, progress: 0, status: 'err', error: why }]
    else jobs = [...jobs, { id, botId, name: file.name, size: file.size, progress: 0, status: 'up', file, ...(folder ? { folder } : {}) }]
  }
  emit()
  pump()
}
/** Waiting jobs are status 'up' with a file still attached; one running has had its file taken. Retry puts a failed one back in line. */
export function retryJob(id: string): void {
  const j = jobs.find((x) => x.id === id)
  if (!j?.file || j.status !== 'err') return
  patch(id, { status: 'up', error: undefined, progress: 0 })
  pump()
}
