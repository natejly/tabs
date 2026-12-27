import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import type { ToolCtx } from '../../tools/types.js'
import { blobPath } from '../../uploads/blobs.js'
import { TranscriptionError } from '../transcription/errors.js'
import { audioProblem, clock, MAX_AUDIO_HOURS, transcribeFile, type AudioProgress } from '../transcription/audiofile.js'
import { chosenModel, MODELS } from '../transcription/whisper.js'
import type { Attachment } from './attach.js'

/** What a turn that read a transcript is marked with: anyone can be speaking in a recording. */
export const AUDIO_SOURCE = 'audio'
/** How long attachment_read waits for a transcript before it returns the part that is done (a test seam). */
export const audioWait = { ms: 240_000 }
export const isAudio = (a: { mediaType: string; blobId?: string }): boolean => !!a.blobId && a.mediaType.startsWith('audio/')

/** What the viewer shows (GET /api/attachments/:id/transcript). `none`: nothing has started, and it can. `model`: what a finished text was made with; with any state but `ready` that is an older one, still there while it is made again or when that did not work out. `running` without `model`: `text` is the part done so far. */
export interface TranscriptStatus { state: 'ready' | 'running' | 'waiting' | 'failed' | 'unavailable' | 'none'; text?: string; model?: string; message?: string; atMs?: number; totalMs?: number }

interface Job extends AudioProgress { begun: boolean; error?: string; ac: AbortController; done: Promise<unknown> }
// By blob id: the same recording attached twice is transcribed once. A failed job stays until it is tried again.
const all = new CtxWeakMap<Map<string, Job>>()
const jobsOf = (ctx: Ctx): Map<string, Job> => { let m = all.get(ctx); if (!m) all.set(ctx, (m = new Map())); return m }
/** Beside the other extracted text: the blob sweep drops it with its recording. Its first line is the id of the speech model that made it. */
const textFile = (ctx: Ctx, blobId: string) => path.join(ctx.cfg.dataRoot, 'blobfull', `${blobId}.txt`)
const readSaved = (ctx: Ctx, blobId: string): { model: string; text: string } | undefined => { try { const s = fs.readFileSync(textFile(ctx, blobId), 'utf8'), i = s.indexOf('\n'); return { model: s.slice(0, i), text: s.slice(i + 1) } } catch { return undefined } }
const label = (model: string): string => MODELS.find((m) => m.id === model)?.label ?? model
// ponytail: one recording at a time per process; each takes four threads for minutes
let tail: Promise<unknown> = Promise.resolve()

/** Starts (or joins, or retries after a failure) the transcript in the background; undefined when it is already there. `again`: make it even so; the old text stays until the new one is finished. */
export function startTranscript(ctx: Ctx, a: Attachment, again = false): Job | undefined {
  const id = a.blobId!, jobs = jobsOf(ctx), had = jobs.get(id)
  if (had && !had.error) return had
  if (!again && fs.existsSync(textFile(ctx, id))) return undefined
  const job: Job = { lines: [], atMs: 0, begun: ![...jobs.values()].some((j) => !j.error), ac: new AbortController(), done: Promise.resolve() }
  jobs.set(id, job)
  job.done = tail = tail.then(async () => {
    if (job.ac.signal.aborted) return
    job.begun = true
    const t0 = Date.now(), src = blobPath(ctx.cfg.dataRoot, id)
    const log = (ok: boolean) => ctx.audit.log('attachment.transcribe', a.agentId, { name: a.name, seconds: Math.round((job.totalMs ?? job.atMs) / 1000), ms: Date.now() - t0, ok })
    try {
      if (!src || !fs.existsSync(src)) throw new TranscriptionError(404, 'provider', 'The original file is gone.')
      const { cut, model } = await transcribeFile(ctx, src, a.name, job, job.ac.signal)
      const out = textFile(ctx, id), tmp = `${out}.${process.pid}.tmp`
      fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
      fs.writeFileSync(tmp, `${model}\n` + [...job.lines, ...(cut ? [`[Only the first ${MAX_AUDIO_HOURS} hours of this recording were transcribed.]`] : [])].join('\n'), { mode: 0o600 })
      fs.renameSync(tmp, out)
      jobs.delete(id)
      log(true)
    } catch (e) {
      if (job.ac.signal.aborted) return
      job.error = e instanceof TranscriptionError ? e.message : 'Transcribing this file failed. Try again.'
      log(false)
    }
  }).catch(() => { /* the server closed under it */ })
  return job
}

/** An owner upload: get going before the message is sent. Quietly does nothing when speech to text is not set up (the Bot and the viewer say so). A recording that has a transcript keeps it, whatever model is chosen now: doing it again can take hours, so only the owner's button does. */
export const beginTranscript = (ctx: Ctx, a: Attachment | undefined): void => { if (a && isAudio(a) && !audioProblem(ctx)) startTranscript(ctx, a) }
/** The owner's button in the viewer: transcribe it, try again after a failure, or replace a finished transcript. */
export function requestTranscript(ctx: Ctx, a: Attachment): TranscriptStatus {
  const message = audioProblem(ctx)
  if (!message) startTranscript(ctx, a, true)
  const s = transcriptStatus(ctx, a)
  return message && (s.state === 'ready' || s.state === 'failed') ? { ...s, state: 'unavailable', message } : s
}

/** Stops every running or waiting transcript except those of the blobs in `kept` (none for Stop all and shutdown); returns how many. */
export function stopTranscripts(ctx: Ctx, kept?: Set<string | undefined>): number {
  let n = 0
  for (const [id, j] of jobsOf(ctx)) if (!kept?.has(id)) { if (!j.error) n++; j.ac.abort(); jobsOf(ctx).delete(id) }
  return n
}

export function transcriptStatus(ctx: Ctx, a: Attachment): TranscriptStatus {
  const j = jobsOf(ctx).get(a.blobId!), s = readSaved(ctx, a.blobId!), old = s && { text: s.text, model: label(s.model) }
  if (j && !j.error) return j.begun ? { state: 'running', text: j.lines.join('\n'), ...old, atMs: j.atMs, ...(j.totalMs ? { totalMs: j.totalMs } : {}) } : { state: 'waiting', ...old }
  if (old) return { ...(j?.error ? { state: 'failed', message: j.error } : { state: 'ready' }), ...old }
  const message = audioProblem(ctx)
  return message ? { state: 'unavailable', message } : j?.error ? { state: 'failed', message: j.error } : { state: 'none' }
}

/** Why attachment_read cannot give a transcript right now, for the owner; undefined = it can: one is there or being made, or can be. */
export const transcriptProblem = (ctx: Ctx, a: Attachment): string | undefined => {
  const j = jobsOf(ctx).get(a.blobId!)
  return (j?.begun && !j.error) || fs.existsSync(textFile(ctx, a.blobId!)) ? undefined : audioProblem(ctx)
}

/** Whether reading it now would wait for a transcript, so asking again is a poll and not a loop. A finished one is given at once, also while it is made again; a queued one fails at once while speech to text is not ready. */
export const isTranscribing = (ctx: Ctx, a: Attachment): boolean =>
  !fs.existsSync(textFile(ctx, a.blobId!)) && !jobsOf(ctx).get(a.blobId!)?.error && !transcriptProblem(ctx, a)

const far = (j: Job) => (j.begun ? `${clock(j.atMs)}${j.totalMs ? ` of ${clock(j.totalMs)}` : ''} done` : 'waiting for another recording')

/** For attachment_read: the transcript's lines, made now if need be. A finished one is given at once, also while it is made again. A long recording gives the part that is done after `audioWait.ms`, or at once when the owner sends a message; Stop ends the wait and not the work. */
export async function readTranscript(c: ToolCtx, a: Attachment): Promise<{ lines: string[]; note: string }> {
  const { ctx } = c, id = a.blobId!
  const running = () => { const j = jobsOf(ctx).get(id); return j && !j.error ? j : undefined }
  /** The finished text; an older one while it is made again or when that did not work out. `why`: what to say when there is none. */
  const finished = (why = ''): { lines: string[]; note: string } => {
    const s = readSaved(ctx, id), now = chosenModel(ctx), j = running()
    if (!s) throw new Error(`There is no transcript of "${a.name}". ${why}`)
    const old = j ? `; made with the ${label(s.model)} speech model and being transcribed again now (${far(j)}): this older text stays until the new one is done, so do not wait for it, and tell the owner if the words look wrong` : s.model === now ? '' : `; made with the ${label(s.model)} speech model; the owner has since chosen ${label(now)}, so if the words look wrong or are in the wrong language, tell them to open the file and press "Transcribe again"`
    return s.text.trim() ? { lines: s.text.split('\n'), note: old } : { lines: [], note: `; no speech was found in it${old}` }
  }
  if (readSaved(ctx, id)) return finished()
  const problem = transcriptProblem(ctx, a)
  if (problem) return finished(problem)
  const job = startTranscript(ctx, a)
  if (!job) return finished()
  const say = () => c.tail(`Transcribing "${a.name}" on this computer: ${far(job)}`)
  say()
  const iv = setInterval(say, 1000)
  let wait: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((r) => {
      wait = setTimeout(r, audioWait.ms)
      void job.done.then(() => r())
      for (const s of [c.signal, c.steerSignal]) if (s?.aborted) r(); else s?.addEventListener('abort', () => r(), { once: true })
    })
  } finally { clearInterval(iv); clearTimeout(wait) }
  if (c.signal.aborted) throw new Error('Stopped')
  if (running() !== job) return finished(job.error ?? 'Transcribing was stopped.')
  // Without the last line: more may still be joined to it, and a Bot that goes on from the next line would never see that.
  return { lines: job.lines.slice(0, -1), note: `; still being transcribed (${far(job)}), so this is only the part done so far: ${c.steerSignal?.aborted ? 'the owner sent a message, so the wait ended early; call attachment_read again if you still need the rest' : 'call attachment_read again to wait for more'}` }
}
