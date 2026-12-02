import { SETTINGS_PATHS } from '@boathouse/protocol'
import { execFile as nodeExecFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { downloadFile, IntegrityError, verifyPinned } from '../../download.js'
import type { Provision, Transcriber } from '../../slots.js'
import { LlamaServer } from '../retrieval/llama.js'
import { TranscriptionError } from './errors.js'
import { recordStt } from './transcriber.js'

/** Mirrors protocol's `LocalWhisperStatus` (slice C adds it there). */
export interface LocalWhisperStatus {
  binary: string | null
  brew: boolean
  model: string
  ready: boolean
  models: { id: string; label: string; mb: number; ready: boolean }[]
  installing?: boolean
  download?: { model: string; received: number; total: number | null }
  error?: string
}
type Exec = (file: string, args: string[], o?: { timeout?: number; maxBuffer?: number }) => Promise<{ stdout: string; stderr?: string }>
export interface WhisperDeps { fetch?: typeof fetch; execFile?: Exec; /** Test seam: the warm server for a model file. */ server?: (model: string) => { ensure(): Promise<{ port: number }> } }

export const MODELS = [
  { id: 'tiny.en', label: 'Tiny (English)', mb: 75 }, { id: 'base.en', label: 'Base (English)', mb: 142 }, { id: 'small.en', label: 'Small (English)', mb: 466 }, { id: 'small.en-tdrz', label: 'Small (English, speaker turns)', mb: 488 },
  { id: 'medium.en', label: 'Medium (English)', mb: 1500 }, { id: 'large-v3-turbo', label: 'Large v3 turbo (multilingual)', mb: 1600 },
]
// Pinned to a whisper.cpp HF commit; sha256 = the LFS oid there.
const HF_COMMIT = '5359861c739e955e79d9a303bcbc70fb988958b1'
export const MODEL_SHA256: Record<string, string> = {
  'tiny.en': '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f',
  'base.en': 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
  'small.en': 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d',
  'medium.en': 'cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356',
  'large-v3-turbo': '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69',
  'small.en-tdrz': 'ceac3ec06d1d98ef71aec665283564631055fd6129b79d8e1be4f9cc33cc54b4', // lives in akashmjn's tinydiarize fork, not ggerganov's repo
}
export const modelUrl = (id: string) => id === 'small.en-tdrz'
  ? 'https://huggingface.co/akashmjn/tinydiarize-whisper.cpp/resolve/d44ba793fc67e509623a88a409723311fa677744/ggml-small.en-tdrz.bin'
  : `https://huggingface.co/ggerganov/whisper.cpp/resolve/${HF_COMMIT}/ggml-${id}.bin`
/** Refuse a model file that fails its pinned hash (checked before whisper-cli or whisper-server is given the path). */
export async function checkModel(ctx: Ctx, id: string): Promise<void> {
  try { await verifyPinned(modelFile(ctx, id), MODEL_SHA256[id], `whisper ${id} model`) } catch (e) {
    if (!(e instanceof IntegrityError)) throw e
    ctx.audit.log('model_integrity_failed', undefined, { model: `whisper:${id}` })
    throw new TranscriptionError(502, 'provider', `The whisper ${id} model file failed its integrity check. Download it again in ${SETTINGS_PATHS.meetings}.`)
  }
}
const KV = 'voice.whisperModel' // predates the rename from the voice plugin: kept so a chosen model survives
const DEFAULT_MODEL = 'base.en'
const DIRS = ['/opt/homebrew/bin', '/usr/local/bin']
const NOT_SET_UP = `Local transcription is not set up. Install whisper.cpp in ${SETTINGS_PATHS.meetings}.`
const defaultExec = promisify(nodeExecFile) as unknown as Exec

// ponytail: one install and one download at a time per process; a second request is refused, not queued
let installing = false
let download: { model: string; received: number; total: number | null } | undefined
let lastError: string | undefined

type Tool = 'whisper' | 'brew' | 'ffmpeg' | 'server'
let forced: Partial<Record<Tool, string | null>> | undefined
/** Test hook: pin the tool lookups (null = not installed); undefined clears. */
export const setTools = (t: typeof forced): void => { forced = t }

/** The packaged app's Resources/bin (scripts/local-bins.mjs puts whisper-cli, whisper-server, llama-server there). */
export const bundledBin = (): string | undefined => { const r = (process as { resourcesPath?: string }).resourcesPath; return r ? path.join(r, 'bin') : undefined }
/** Order: env override (BOATHOUSE_WHISPER_CLI / BOATHOUSE_WHISPER_SERVER), the bundled binary, then PATH and Homebrew. */
const find = (names: string[], env?: string): string | null => {
  const dirs = [...(bundledBin() ? [bundledBin()!] : []), ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean), ...DIRS]
  const over = env ? process.env[env] : undefined
  if (over) try { fs.accessSync(over, fs.constants.X_OK); return over } catch { /* fall through */ }
  for (const d of dirs) for (const n of names) { const p = path.join(d, n); try { fs.accessSync(p, fs.constants.X_OK); return p } catch { /* next */ } }
  return null
}
// Looked up per call: cheap, and an install shows up at once.
const pick = (k: Tool, names: string[], env?: string): string | null => (forced && k in forced ? forced[k]! : find(names, env))
export const findBinary = (): string | null => pick('whisper', ['whisper-cli', 'whisper-cpp'], 'BOATHOUSE_WHISPER_CLI')
export const findBrew = (): string | null => pick('brew', ['brew'])
export const findFfmpeg = (): string | null => pick('ffmpeg', ['ffmpeg'])
// Not via pick(): under setTools a missing 'server' means none, so tests never reach the machine's real whisper-server.
export const findServer = (): string | null => (forced ? forced.server ?? null : find(['whisper-server'], 'BOATHOUSE_WHISPER_SERVER'))

// ponytail: one warm model at a time; a model switch stops the old server. The fast path is greedy `-nt` only, so no tdrz turns.
let warm: { model: string; srv: LlamaServer } | undefined
const warmServer = (model: string): LlamaServer => {
  if (warm?.model === model) return warm.srv
  warm?.srv.stop()
  const srv = new LlamaServer(() => ['-m', model, '-t', '4', '-bo', '1', '-bs', '1', '-nt', '-l', 'en'], 30_000, { name: 'whisper-server', bin: findServer, fixed: (p) => ['--host', '127.0.0.1', '--port', String(p)], health: '/', missing: 'no whisper-server' })
  warm = { model, srv }
  return srv
}
/** Stop the warm whisper-server (tests, shutdown). */
export const stopWarm = (): void => { warm?.srv.stop(); warm = undefined }

const modelDir = (ctx: Ctx) => path.join(ctx.cfg.dataRoot, 'whisper')
const modelFile = (ctx: Ctx, id: string) => path.join(modelDir(ctx), `ggml-${id}.bin`)
export const chosenModel = (ctx: Ctx): string => { const m = kvGet(ctx.db, KV); return MODELS.some((x) => x.id === m) ? m! : DEFAULT_MODEL }
export const setModel = (ctx: Ctx, id: string): void => kvSet(ctx.db, KV, id)

export function localStatus(ctx: Ctx): LocalWhisperStatus {
  const binary = findBinary(), model = chosenModel(ctx)
  const models = MODELS.map((m) => ({ ...m, ready: fs.existsSync(modelFile(ctx, m.id)) }))
  return {
    binary, brew: !!findBrew(), model, ready: !!binary && models.find((m) => m.id === model)!.ready, models,
    ...(installing ? { installing } : {}), ...(download ? { download: { ...download } } : {}), ...(lastError ? { error: lastError } : {}),
  }
}
export const isInstalling = (): boolean => installing

export async function installWhisper(deps: WhisperDeps = {}): Promise<void> {
  const brew = findBrew()
  if (installing || !brew) return
  installing = true
  lastError = undefined
  try { await (deps.execFile ?? defaultExec)(brew, ['install', 'whisper-cpp'], { timeout: 15 * 60_000, maxBuffer: 1024 * 1024 }) } catch (e) {
    const tail = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').slice(-2).join(' ').slice(0, 200)
    lastError = `Installing whisper.cpp with Homebrew failed.${tail ? ` ${tail}` : ''}`
  } finally { installing = false }
}

export async function downloadModel(ctx: Ctx, id: string, deps: WhisperDeps = {}): Promise<void> {
  if (download) return
  const file = modelFile(ctx, id)
  download = { model: id, received: 0, total: null }
  lastError = undefined
  try {
    fs.mkdirSync(modelDir(ctx), { recursive: true })
    await downloadFile({ url: modelUrl(id), dest: file, sha256: MODEL_SHA256[id], fetch: deps.fetch, onProgress: (received, total) => { download!.received = received; download!.total = total } })
  } catch {
    lastError = 'Downloading the model failed. Check the internet connection and try again.'
  } finally { download = undefined }
}

// ponytail: one whisper-cli at a time per process; add a worker pool if a Mac with many cores needs it
let chain: Promise<unknown> = Promise.resolve()
const serial = <T>(f: () => Promise<T>): Promise<T> => { const r = chain.then(f, f); chain = r.catch(() => {}); return r }

const TS = /^\[(\d+):(\d+):(\d+)[.,](\d+) --> (\d+):(\d+):(\d+)[.,](\d+)\]\s*(.*)$/
const ms = (h: string, m: string, s: string, f: string) => ((+h * 60 + +m) * 60 + +s) * 1000 + Number(f.padEnd(3, '0').slice(0, 3))
/** whisper-cli `-tdrz` stdout (`[hh:mm:ss.mmm --> hh:mm:ss.mmm]   text`, `[SPEAKER_TURN]` ends a speaker's turn) to turns. */
export function parseTdrz(stdout: string): { t0: number; t1: number; text: string }[] {
  const out: { t0: number; t1: number; text: string }[] = []
  let cur: { t0: number; t1: number; text: string } | undefined
  const flush = () => { if (cur?.text) out.push(cur); cur = undefined }
  for (const line of stdout.split('\n')) {
    const m = TS.exec(line.trim())
    if (!m) continue
    const turn = /\[SPEAKER_TURN\]/.test(m[9]!), text = m[9]!.replace(/\[SPEAKER_TURN\]/g, ' ').replace(/\s+/g, ' ').trim()
    cur = cur ? { ...cur, t1: ms(m[5]!, m[6]!, m[7]!, m[8]!), text: `${cur.text} ${text}`.trim() } : { t0: ms(m[1]!, m[2]!, m[3]!, m[4]!), t1: ms(m[5]!, m[6]!, m[7]!, m[8]!), text }
    if (turn) flush()
  }
  flush()
  return out
}

const EXT: Record<string, string> = { 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/webm': 'webm', 'audio/mp4': 'mp4' }

export function whisperTranscriber(ctx: Ctx, deps: WhisperDeps = {}): Transcriber {
  const exec = deps.execFile ?? defaultExec
  const viaServer = async (input: string, model: string, lang: string, prompt?: string): Promise<string> => {
    const { port } = await (deps.server ?? warmServer)(model).ensure()
    const form = new FormData()
    form.set('file', new Blob([fs.readFileSync(input)], { type: 'audio/wav' }), 'a.wav')
    form.set('response_format', 'json'); form.set('temperature', '0.0'); form.set('language', lang)
    if (prompt) form.set('prompt', prompt)
    const res = await (deps.fetch ?? ((u, i) => globalThis.fetch(u, i)))(`http://127.0.0.1:${port}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) })
    const j = (await res.json()) as { text?: string; error?: string }
    if (!res.ok || typeof j.text !== 'string') throw new Error(j.error ?? `whisper-server ${res.status}`)
    return j.text.replace(/\s+/g, ' ').trim()
  }
  const run = async (a: { bytes: Buffer; mime: string }, language: string | undefined, greedy: boolean, prompt?: string) => {
    const bin = findBinary(), id = chosenModel(ctx), model = modelFile(ctx, id)
    if (!bin || !fs.existsSync(model)) throw new TranscriptionError(503, 'no_key', NOT_SET_UP)
    await checkModel(ctx, id)
    const ext = EXT[a.mime.split(';')[0]!.trim().toLowerCase()] ?? 'wav'
    const base = path.join(os.tmpdir(), `boathouse-${randomUUID()}`), made: string[] = []
    try {
      let input = `${base}.${ext}`
      made.push(input)
      fs.writeFileSync(input, a.bytes)
      if (ext === 'webm' || ext === 'mp4') {
        const ff = findFfmpeg()
        if (!ff) throw new TranscriptionError(502, 'provider', 'Local transcription needs ffmpeg for this audio format. brew install ffmpeg')
        const out = `${base}.wav`
        made.push(out)
        await exec(ff, ['-y', '-i', input, '-ar', '16000', '-ac', '1', '-f', 'wav', out], { timeout: 60_000, maxBuffer: 1024 * 1024 })
        input = out
      }
      const lang = /\.en(-|$)/.test(id) ? 'en' : (language ?? 'en') // the .en models refuse other languages
      if (greedy && (deps.server || findServer())) {
        try { return { text: await viaServer(input, model, lang, prompt), engine: 'server' as const } } catch { /* fall back to whisper-cli below, silently */ }
      }
      const tdrz = id.endsWith('-tdrz') && !greedy // timestamps stay on so the turns can be told apart
      const args = ['-m', model, '-f', input, ...(tdrz ? [] : ['-nt']), '-np', '-l', lang, '-t', '4', ...(greedy ? ['-bo', '1', '-bs', '1'] : []), ...(id.endsWith('-tdrz') ? ['-tdrz'] : []), ...(prompt ? ['--prompt', prompt] : [])]
      const { stdout } = await serial(() => exec(bin, args, { timeout: greedy ? 60_000 : 600_000, maxBuffer: 1024 * 1024 }))
      const turns = tdrz ? parseTdrz(stdout) : []
      if (turns.length) return { text: turns.map((t) => t.text).join('\n'), turns, wav: fs.readFileSync(input), engine: 'cli' as const }
      return { engine: 'cli' as const, text: stdout.replace(/^\[\d+:\d+:\d+[.,]\d+ --> [^\]]*\]/gm, '').split('\n').join(' ').replace(/\s+/g, ' ').replace(/ ?\[SPEAKER_TURN\] ?/g, '\n').trim() }
    } catch (e) {
      throw e instanceof TranscriptionError ? e : new TranscriptionError(502, 'provider', 'Local transcription failed. Try again.')
    } finally { for (const f of made) fs.rmSync(f, { force: true }) }
  }
  return {
    partial: (a, o = {}) => run(a, o.language, true), // partials are not ledger rows: only the final transcript is
    transcribe: async (a, o = {}) => {
      const r = await run(a, o.language, !!o.fast, o.prompt)
      recordStt(ctx, `local:whisper-${chosenModel(ctx)}`, a.bytes.length)
      return r
    },
  }
}

export const localProvision = (deps: WhisperDeps): Provision<'transcriber'> => ({
  slot: 'transcriber', id: 'local', label: 'Local (whisper.cpp)', description: 'Runs on this computer. No key, works offline.',
  impl: (ctx) => whisperTranscriber(ctx, deps),
  status: (ctx) => (!findBinary() ? { state: 'needs_connection', hint: `Install whisper.cpp in ${SETTINGS_PATHS.meetings}.` } : !localStatus(ctx).ready ? { state: 'needs_connection', hint: `Download the whisper model in ${SETTINGS_PATHS.meetings}.` } : { state: 'ready' }),
})
