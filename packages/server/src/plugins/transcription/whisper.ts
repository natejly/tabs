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
import { engineDir, installEngine, linuxBuild, type EngineBuild } from './whisper-linux.js'

/** Mirrors protocol's `LocalWhisperStatus` (slice C adds it there). */
export interface LocalWhisperStatus {
  binary: string | null
  brew: boolean
  /** Linux: Install downloads whisper.cpp itself, no package manager. */
  direct?: boolean
  model: string
  ready: boolean
  models: { id: string; label: string; mb: number; ready: boolean; lang: ModelLang; linked?: boolean }[]
  /** The warm whisper-server holds a model in memory right now. */
  loaded?: boolean
  installing?: boolean
  download?: { model: string; received: number; total: number | null }
  error?: string
}
type Exec = (file: string, args: string[], o?: { timeout?: number; maxBuffer?: number }) => Promise<{ stdout: string; stderr?: string }>
export interface WhisperDeps { fetch?: typeof fetch; execFile?: Exec; /** Test seam: the Linux build to install (null = none here). */ build?: EngineBuild | null; /** Test seam: the warm server for a model file. */ server?: (model: string) => { ensure(): Promise<{ port: number }> } }

export type ModelLang = 'en' | 'multi'
export const MODELS: { id: string; label: string; mb: number; lang: ModelLang }[] = [
  { id: 'tiny.en', label: 'Tiny (English)', mb: 75, lang: 'en' }, { id: 'base.en', label: 'Base (English)', mb: 142, lang: 'en' }, { id: 'small.en', label: 'Small (English)', mb: 466, lang: 'en' }, { id: 'small.en-tdrz', label: 'Small (English, speaker turns)', mb: 488, lang: 'en' },
  { id: 'medium.en', label: 'Medium (English)', mb: 1500, lang: 'en' }, { id: 'large-v3-turbo', label: 'Large v3 turbo (multilingual)', mb: 1600, lang: 'multi' },
  { id: 'tiny', label: 'Tiny (multilingual)', mb: 74, lang: 'multi' }, { id: 'base', label: 'Base (multilingual)', mb: 141, lang: 'multi' }, { id: 'small', label: 'Small (multilingual)', mb: 465, lang: 'multi' },
  { id: 'medium', label: 'Medium (multilingual)', mb: 1500, lang: 'multi' }, { id: 'large-v3', label: 'Large v3 (multilingual)', mb: 3000, lang: 'multi' },
]
// Pinned to a whisper.cpp HF commit; sha256 = the LFS oid there.
const HF_COMMIT = '5359861c739e955e79d9a303bcbc70fb988958b1'
export const MODEL_SHA256: Record<string, string> = {
  'tiny.en': '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f',
  'base.en': 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
  'small.en': 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d',
  'medium.en': 'cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356',
  'large-v3-turbo': '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69',
  tiny: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
  base: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
  small: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
  medium: '6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208',
  'large-v3': '64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2',
  'small.en-tdrz': 'ceac3ec06d1d98ef71aec665283564631055fd6129b79d8e1be4f9cc33cc54b4', // lives in akashmjn's tinydiarize fork, not ggerganov's repo
}
export const modelUrl = (id: string) => id === 'small.en-tdrz'
  ? 'https://huggingface.co/akashmjn/tinydiarize-whisper.cpp/resolve/d44ba793fc67e509623a88a409723311fa677744/ggml-small.en-tdrz.bin'
  : `https://huggingface.co/ggerganov/whisper.cpp/resolve/${HF_COMMIT}/ggml-${id}.bin`
/** Refuse a model file that fails its pinned hash (checked before whisper-cli or whisper-server is given the path). */
export async function checkModel(ctx: Ctx, id: string): Promise<void> {
  if (links(ctx)[id]) return // a file the owner linked is theirs: no pinned hash applies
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
// The data folder's own engine (Linux install), set by whoever has the ctx before a lookup.
let installed: string | undefined
const useEngine = (ctx: Ctx): void => { installed = engineDir(modelDir(ctx)) }
/** Order: env override (BOATHOUSE_WHISPER_CLI / BOATHOUSE_WHISPER_SERVER), the bundled binary, PATH and Homebrew, then the one Tabs installed. */
const find = (names: string[], env?: string): string | null => {
  const dirs = [...(bundledBin() ? [bundledBin()!] : []), ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean), ...DIRS, ...(installed ? [installed] : [])]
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
let warm: { model: string; cpu: boolean; srv: LlamaServer } | undefined
let idle: ReturnType<typeof setTimeout> | undefined
let gpuFailed = false // "Auto" falls back to CPU for the rest of this run after one GPU error
const warmServer = (model: string, cpu: boolean): LlamaServer => {
  if (warm?.model === model && warm.cpu === cpu) return warm.srv
  warm?.srv.stop()
  const srv = new LlamaServer(() => ['-m', model, '-t', '4', '-bo', '1', '-bs', '1', '-nt', '-l', 'en', ...(cpu ? ['-ng'] : [])], 30_000, { name: 'whisper-server', bin: findServer, fixed: (p) => ['--host', '127.0.0.1', '--port', String(p)], health: '/', missing: 'no whisper-server' })
  warm = { model, cpu, srv }
  return srv
}
/** Stop the warm whisper-server: tests, shutdown, "Unload now" and the idle timeout. The model file stays. */
export const stopWarm = (): void => { clearTimeout(idle); idle = undefined; warm?.srv.stop(); warm = undefined }
export const unloadNow = stopWarm
export const isLoaded = (): boolean => !!warm
/** The idle timeouts the Voice page offers; `now` unloads right after each request, `never` keeps the model warm. */
export const IDLE_UNLOAD_MS = { never: 0, now: -1, '2m': 120_000, '5m': 300_000, '10m': 600_000, '15m': 900_000, '1h': 3_600_000 } as const
/** Re-arm the idle timer after a request; the timer never keeps the process alive. */
export function armIdle(setting: keyof typeof IDLE_UNLOAD_MS): void {
  clearTimeout(idle); idle = undefined
  const ms = IDLE_UNLOAD_MS[setting] ?? 0
  if (ms < 0) stopWarm()
  else if (ms > 0 && warm) { idle = setTimeout(stopWarm, ms); idle.unref?.() }
}
/** Whether this run should keep the GPU off: the owner chose CPU, or Auto already saw the GPU fail. */
export const cpuOnly = (device: string): boolean => device === 'cpu' || (device === 'auto' && gpuFailed)
export const resetGpuFallback = (): void => { gpuFailed = false }
/** Auto saw the GPU fail: keep it off for the rest of this run. */
export const noteGpuFailure = (): void => { gpuFailed = true }

export const modelDir = (ctx: Ctx) => path.join(ctx.cfg.dataRoot, 'whisper')
const ownFile = (ctx: Ctx, id: string) => path.join(modelDir(ctx), `ggml-${id}.bin`)
const LINKS = 'voice.whisperLinks' // { modelId: absolute path } of files the owner linked with "Use existing"
const links = (ctx: Ctx): Record<string, string> => { try { const j = JSON.parse(kvGet(ctx.db, LINKS) ?? '{}') as Record<string, unknown>; return Object.fromEntries(Object.entries(j).filter(([id, v]) => typeof v === 'string' && MODELS.some((m) => m.id === id))) as Record<string, string> } catch { return {} } }
export const modelFile = (ctx: Ctx, id: string): string => links(ctx)[id] ?? ownFile(ctx, id)

/** A whisper.cpp model starts with the ggml magic ("lmgg" little-endian). Anything else is not handed to whisper. */
export function isGgmlFile(file: string): boolean {
  try {
    if (!path.isAbsolute(file) || !fs.statSync(file).isFile() || fs.statSync(file).size < 1_000_000) return false
    const fd = fs.openSync(file, 'r'), b = Buffer.alloc(4)
    try { fs.readSync(fd, b, 0, 4, 0) } finally { fs.closeSync(fd) }
    return b.readUInt32LE(0) === 0x67676d6c
  } catch { return false }
}
const idOfFile = (file: string): string | undefined => { const m = /^ggml-(.+)\.bin$/.exec(path.basename(file)); return m && MODELS.some((x) => x.id === m[1]) ? m[1] : undefined }
/** Files already on this Mac that look like whisper.cpp models: Handy's folder and the Hugging Face cache. Read only. */
export function discoverExisting(ctx: Ctx, home = os.homedir()): { id: string; path: string; mb: number; source: string }[] {
  const dirs: [string, string][] = [[path.join(home, 'Library/Application Support/com.pais.handy/models'), 'Handy']]
  const snaps = path.join(home, '.cache/huggingface/hub/models--ggerganov--whisper.cpp/snapshots')
  try { for (const d of fs.readdirSync(snaps)) dirs.push([path.join(snaps, d), 'Hugging Face cache']) } catch { /* no cache */ }
  const out: { id: string; path: string; mb: number; source: string }[] = []
  for (const [dir, source] of dirs) {
    let names: string[] = []
    try { names = fs.readdirSync(dir) } catch { continue }
    for (const n of names) {
      const file = path.join(dir, n), id = idOfFile(file)
      if (id && !fs.existsSync(ownFile(ctx, id)) && !links(ctx)[id] && isGgmlFile(file)) out.push({ id, path: file, mb: Math.round(fs.statSync(file).size / 1e6), source })
    }
  }
  return out
}
/** "Use existing": remember a file on disk as the file for a model id. */
export function linkModel(ctx: Ctx, id: string, file: string): void {
  if (!MODELS.some((m) => m.id === id)) throw new TranscriptionError(400, 'provider', 'Unknown model.')
  if (!isGgmlFile(file)) throw new TranscriptionError(400, 'provider', 'That file is not a whisper.cpp model (ggml .bin).')
  kvSet(ctx.db, LINKS, JSON.stringify({ ...links(ctx), [id]: file }))
}
/** Forget a linked file (it stays on disk), or delete the downloaded copy. */
export function removeModel(ctx: Ctx, id: string): void {
  const l = links(ctx)
  if (l[id]) { delete l[id]; kvSet(ctx.db, LINKS, JSON.stringify(l)); return }
  if (chosenModel(ctx) === id) throw new TranscriptionError(400, 'provider', 'This is the model in use. Pick another model first.')
  fs.rmSync(ownFile(ctx, id), { force: true })
}
export const chosenModel = (ctx: Ctx): string => { const m = kvGet(ctx.db, KV); return MODELS.some((x) => x.id === m) ? m! : DEFAULT_MODEL }
export const setModel = (ctx: Ctx, id: string): void => kvSet(ctx.db, KV, id)

export function localStatus(ctx: Ctx): LocalWhisperStatus {
  useEngine(ctx)
  const binary = findBinary(), model = chosenModel(ctx)
  const l = links(ctx)
  const models = MODELS.map((m) => ({ ...m, ready: fs.existsSync(modelFile(ctx, m.id)), ...(l[m.id] ? { linked: true } : {}) }))
  return {
    binary, brew: !!findBrew(), ...(ownBuild() ? { direct: true } : {}), model, ready: !!binary && models.find((m) => m.id === model)!.ready, models, ...(warm ? { loaded: true } : {}),
    ...(installing ? { installing } : {}), ...(download ? { download: { ...download } } : {}), ...(lastError ? { error: lastError } : {}),
  }
}
export const isInstalling = (): boolean => installing

// Not under setTools: a test that pins the tools must never reach the network for a real engine.
const ownBuild = (): EngineBuild | null => (forced ? null : linuxBuild() ?? null)

/** The owner's Install click: Homebrew on macOS; on Linux the pinned release build and then the chosen model, so one click is enough. */
export async function installWhisper(deps: WhisperDeps = {}, ctx?: Ctx): Promise<void> {
  const build = deps.build === undefined ? ownBuild() : deps.build
  const brew = findBrew()
  if (installing || (!(build && ctx) && !brew)) return
  installing = true
  lastError = undefined
  try {
    if (build && ctx) {
      download = { model: 'engine', received: 0, total: null }
      try { await installEngine(modelDir(ctx), build, { fetch: deps.fetch, onProgress: (received, total) => { download = { model: 'engine', received, total } } }) } finally { download = undefined }
      if (!fs.existsSync(modelFile(ctx, chosenModel(ctx)))) await downloadModel(ctx, chosenModel(ctx), deps)
    } else await (deps.execFile ?? defaultExec)(brew!, ['install', 'whisper-cpp'], { timeout: 15 * 60_000, maxBuffer: 1024 * 1024 })
  } catch (e) {
    const tail = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').slice(-2).join(' ').slice(0, 200)
    lastError = build && ctx ? 'Installing whisper.cpp failed. Check the internet connection and try again.' : `Installing whisper.cpp with Homebrew failed.${tail ? ` ${tail}` : ''}`
  } finally { installing = false }
}

export async function downloadModel(ctx: Ctx, id: string, deps: WhisperDeps = {}): Promise<void> {
  if (download) return
  const file = ownFile(ctx, id)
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
/** One whisper-cli stdout line, `[hh:mm:ss.mmm --> hh:mm:ss.mmm]   text`; undefined for any other line. */
export const segmentOf = (line: string): { t0: number; t1: number; text: string } | undefined => {
  const m = TS.exec(line.trim())
  return m ? { t0: ms(m[1]!, m[2]!, m[3]!, m[4]!), t1: ms(m[5]!, m[6]!, m[7]!, m[8]!), text: m[9]! } : undefined
}
/** whisper-cli `-tdrz` stdout (`[hh:mm:ss.mmm --> hh:mm:ss.mmm]   text`, `[SPEAKER_TURN]` ends a speaker's turn) to turns. */
export function parseTdrz(stdout: string): { t0: number; t1: number; text: string }[] {
  const out: { t0: number; t1: number; text: string }[] = []
  let cur: { t0: number; t1: number; text: string } | undefined
  const flush = () => { if (cur?.text) out.push(cur); cur = undefined }
  for (const line of stdout.split('\n')) {
    const s = segmentOf(line)
    if (!s) continue
    const turn = /\[SPEAKER_TURN\]/.test(s.text), text = s.text.replace(/\[SPEAKER_TURN\]/g, ' ').replace(/\s+/g, ' ').trim()
    cur = cur ? { ...cur, t1: s.t1, text: `${cur.text} ${text}`.trim() } : { t0: s.t0, t1: s.t1, text }
    if (turn) flush()
  }
  flush()
  return out
}

const EXT: Record<string, string> = { 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/webm': 'webm', 'audio/mp4': 'mp4' }

export function whisperTranscriber(ctx: Ctx, deps: WhisperDeps = {}): Transcriber {
  const exec = deps.execFile ?? defaultExec
  useEngine(ctx)
  const viaServer = async (input: string, model: string, lang: string, prompt?: string): Promise<string> => {
    const st = ctx.settings.get()
    const { port } = await (deps.server ? deps.server(model) : warmServer(model, cpuOnly(st.voiceDevice))).ensure()
    const form = new FormData()
    form.set('file', new Blob([fs.readFileSync(input)], { type: 'audio/wav' }), 'a.wav')
    form.set('response_format', 'json'); form.set('temperature', '0.0'); form.set('language', lang)
    if (prompt) form.set('prompt', prompt)
    const res = await (deps.fetch ?? ((u, i) => globalThis.fetch(u, i)))(`http://127.0.0.1:${port}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) })
    const j = (await res.json()) as { text?: string; error?: string }
    if (!res.ok || typeof j.text !== 'string') throw new Error(j.error ?? `whisper-server ${res.status}`)
    armIdle(st.voiceIdleUnload) // the clock restarts after every request
    return j.text.replace(/\s+/g, ' ').trim()
  }
  const run = async (a: { bytes: Buffer; mime: string }, language: string | undefined, greedy: boolean, prompt?: string) => {
    useEngine(ctx)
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
        if (!ff) throw new TranscriptionError(502, 'provider', `Local transcription needs ffmpeg for this audio format. ${process.platform === 'linux' ? 'sudo apt install ffmpeg' : 'brew install ffmpeg'}`)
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
      const device = ctx.settings.get().voiceDevice
      const go = (a: string[]) => serial(() => exec(bin, a, { timeout: greedy ? 60_000 : 600_000, maxBuffer: 1024 * 1024 }))
      const withDevice = cpuOnly(device) ? [...args, '-ng'] : args
      // Auto: one GPU failure (a crash or a Metal error) retries on the CPU and keeps the GPU off for this run.
      const { stdout } = await go(withDevice).catch((e) => { if (device !== 'auto' || gpuFailed || cpuOnly(device)) throw e; gpuFailed = true; return go([...args, '-ng']) })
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
  status: (ctx) => (useEngine(ctx), !findBinary() ? { state: 'needs_connection', hint: `Install whisper.cpp in ${SETTINGS_PATHS.meetings}.` } : !localStatus(ctx).ready ? { state: 'needs_connection', hint: `Download the whisper model in ${SETTINGS_PATHS.meetings}.` } : { state: 'ready' }),
})
