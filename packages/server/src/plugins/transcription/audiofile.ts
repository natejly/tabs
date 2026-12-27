// A whole recording on disk, transcribed by the local whisper.cpp. Always local, whatever transcriber is chosen: the file never leaves this computer.
import { SETTINGS_PATHS } from '@boathouse/protocol'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { freeBytes } from '../../uploads/blobs.js'
import { DISK_MIN_FREE } from '../../uploads/limits.js'
import { TranscriptionError } from './errors.js'
import { recordStt } from './transcriber.js'
import { checkModel, chosenModel, cpuOnly, findBinary, findFfmpeg, localStatus, modelDir, modelFile, noteGpuFailure, segmentOf } from './whisper.js'

/** whisper.cpp holds the whole recording in memory (about 230 MB an hour), so a longer one is cut here and says so. */
export const MAX_AUDIO_HOURS = 3
const MAX_MS = MAX_AUDIO_HOURS * 3_600_000
/** No total limit (a slow computer may need an hour): a program that prints nothing for this long is stuck. */
const STALL_MS = 600_000
/** Short segments are joined up to this many characters, so a line is a sentence or two and not a few words. */
const LINE_CHARS = 240
/** What whisper-cli opens by itself; everything else goes through ffmpeg. */
const NATIVE = /\.(wav|mp3|flac|ogg|oga)$/i
// Only plain containers and only this file: a playlist or a reference inside a hostile file cannot make ffmpeg open another file or the network.
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', 'wav,w64,aiff,caf,mp3,mov,ogg,flac,aac,matroska']

/** Where a recording is decoded to while it is read: owner-only, and in the models folder because backups skip that one. */
const tempDir = (ctx: Ctx): string => path.join(modelDir(ctx), 'tmp')
/** At start and at stop: a quit does not wait for a running transcript to remove its own file, and a killed server cannot. */
export const clearTempAudio = (ctx: Ctx): void => fs.rmSync(tempDir(ctx), { recursive: true, force: true })

/** Filled in while the recording is transcribed: `[mm:ss] text` lines, how far it got and, once known, how long the recording is. */
export interface AudioProgress { lines: string[]; atMs: number; totalMs?: number }

const fail = (message: string): TranscriptionError => new TranscriptionError(502, 'provider', message)
const two = (n: number) => String(n).padStart(2, '0')
/** `07:05`, or `1:07:05` from an hour up. */
export const clock = (ms: number): string => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600); return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` }

/** Why a recording cannot be transcribed here right now, as a sentence for the owner; undefined = it can. */
export function audioProblem(ctx: Ctx): string | undefined {
  if (ctx.plugins.isOff('transcription')) return `Speech to text is turned off in ${SETTINGS_PATHS.builtIn}.`
  const s = localStatus(ctx)
  if (s.ready) return undefined
  if (s.installing || s.download) return `Speech to text is still being set up in ${SETTINGS_PATHS.voice}. Try again when it is done.`
  return s.binary ? `No speech model is downloaded on this computer. Download one in ${SETTINGS_PATHS.voice}, under More.` : `Speech to text is not set up on this computer. Set it up in ${SETTINGS_PATHS.voice}.`
}

/** Runs a program at low priority (live dictation goes first), a stdout line at a time. `onLine` returning true ends it early. Rejects with its last stderr, on a stall, or when `signal` aborts. */
function run(bin: string, args: string[], signal: AbortSignal, onLine: (l: string) => boolean | void = () => {}, onErr: (tail: string) => void = () => {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    try { if (p.pid) os.setPriority(p.pid, 10) } catch { /* normal priority then */ }
    let out = '', err = '', enough = false, why: Error | undefined
    const kill = (e?: Error) => { why ??= e; p.kill('SIGKILL') }
    const stop = () => kill(fail('Transcribing was stopped.'))
    const idle = setTimeout(() => kill(fail(`Transcribing stopped making progress. A smaller speech model may work better (${SETTINGS_PATHS.voice}).`)), STALL_MS)
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true })
    const take = (l: string) => { if (!enough && onLine(l)) { enough = true; kill() } }
    p.stdout.setEncoding('utf8').on('data', (d: string) => { idle.refresh(); const ls = (out + d).split('\n'); out = ls.pop()!; ls.forEach(take) })
    p.stderr.setEncoding('utf8').on('data', (d: string) => { idle.refresh(); err = (err + d).slice(-4000); onErr(err) })
    const end = (e?: Error) => { clearTimeout(idle); signal.removeEventListener('abort', stop); if (e) reject(e); else resolve() }
    p.once('error', end)
    p.once('exit', () => { if (why || enough) end(why) }) // killed: nothing more is wanted from its pipes
    p.once('close', (code) => { if (out) take(out); end(why ?? (code === 0 || enough ? undefined : new Error(err || `exit ${code}`))) })
  })
}

/** Transcribes `file` (its own name decides whether ffmpeg is needed) into `p`. Throws a TranscriptionError the owner can read. `cut`: only the first MAX_AUDIO_HOURS were done; `model`: the one it was done with. */
export async function transcribeFile(ctx: Ctx, file: string, name: string, p: AudioProgress, signal: AbortSignal): Promise<{ cut: boolean; model: string }> {
  const problem = audioProblem(ctx)
  if (problem) throw new TranscriptionError(503, 'no_key', problem)
  const id = chosenModel(ctx), bin = findBinary()!, ff = findFfmpeg()
  await checkModel(ctx, id)
  const more = `Install ffmpeg (${process.platform === 'linux' ? 'sudo apt install ffmpeg' : 'brew install ffmpeg'}) and try again.`
  if (!ff && !NATIVE.test(name)) throw fail(`Reading this audio format needs ffmpeg, which is not installed. ${more}`)
  const unreadable = () => fail(`This file could not be read as audio. It may be damaged, or not a recording.${ff ? '' : ` If it plays elsewhere: ${more}`}`)
  const dir = tempDir(ctx), wav = path.join(dir, `${randomUUID()}.wav`)
  try {
    if (ff) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      if (freeBytes(dir) < DISK_MIN_FREE) throw fail('The disk is nearly full. Free some space and try again.')
      await run(ff, ['-nostdin', '-v', 'error', '-y', ...SAFE_INPUT, '-i', file, '-map', '0:a:0', '-t', String(MAX_MS / 1000), '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', wav], signal).catch((e) => { throw e instanceof TranscriptionError ? e : unreadable() })
    }
    const args = ['-m', modelFile(ctx, id), '-f', ff ? wav : file, '-l', /\.en(-|$)/.test(id) ? 'en' : 'auto', '-t', '4', '-pp'] // -pp: progress on stderr, so a long silence does not look like a stall
    let cut = false, last = 0
    const whisper = (cpu: boolean): Promise<void> => {
      Object.assign(p, { lines: [], atMs: 0 })
      return run(bin, cpu ? [...args, '-ng'] : args, signal, (l) => {
        const s = segmentOf(l)
        if (!s) return
        if (s.t0 >= MAX_MS) return (cut = true)
        p.atMs = s.t1
        const text = s.text.replace(/\[(BLANK_AUDIO|SPEAKER_TURN)\]/g, ' ').replace(/\s+/g, ' ').trim()
        if (!text) return
        if (p.lines.length && last + text.length < LINE_CHARS) p.lines[p.lines.length - 1] += ` ${text}`
        else { p.lines.push(`[${clock(s.t0)}] ${text}`); last = 0 }
        last += text.length + 1
      }, (e) => {
        const sec = Number(/samples, ([\d.]+) sec/.exec(e)?.[1])
        if (sec) { p.totalMs = Math.min(sec * 1000, MAX_MS); cut = sec * 1000 >= MAX_MS }
      }).catch((e) => { throw e instanceof TranscriptionError ? e : /failed to read audio/.test((e as Error).message) ? unreadable() : e })
    }
    const device = ctx.settings.get().voiceDevice, cpu = cpuOnly(device)
    // Auto: one crash (often a GPU error) is tried again on the CPU, as dictation does.
    await whisper(cpu).catch((e) => { if (cpu || device !== 'auto' || e instanceof TranscriptionError) throw e; noteGpuFailure(); return whisper(true) })
    recordStt(ctx, `local:whisper-${id}`, (p.totalMs ?? p.atMs) * 4) // by length, at the 4 kB/s its estimate assumes: a WAV's own size would book millions of tokens
    return { cut, model: id }
  } catch (e) {
    throw e instanceof TranscriptionError ? e : fail('Transcribing this file failed. Try again.')
  } finally { fs.rmSync(wav, { force: true }) }
}
