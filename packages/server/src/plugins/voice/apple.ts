import { execFile as nodeExecFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Ctx } from '../../ctx.js'
import type { Provision, Transcriber } from '../../slots.js'
import { VoiceError } from './errors.js'
import { findFfmpeg } from './whisper.js'

type Exec = (file: string, args: string[], o?: { timeout?: number; maxBuffer?: number }) => Promise<{ stdout: string; stderr?: string }>
export interface AppleDeps {
  execFile?: Exec
  exists?: (p: string) => boolean
  /** swiftc src -> dest */
  compile?: (src: string, dest: string) => Promise<void>
  platform?: string
  release?: string
}

const SWIFTC = '/usr/bin/swiftc' // fixed path: a PATH entry must not decide what compiles our helper
const SRC = fileURLToPath(new URL('../../../native/speech/main.swift', import.meta.url))
const defaultExec = promisify(nodeExecFile) as unknown as Exec
const defaultCompile = async (src: string, dest: string) => { await defaultExec(SWIFTC, ['-O', '-o', dest, src], { timeout: 3 * 60_000, maxBuffer: 1024 * 1024 }) }
const EXT: Record<string, string> = { 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/webm': 'webm', 'audio/mp4': 'm4a' }
const LOCALES: Record<string, string> = { en: 'en_US', de: 'de_DE', fr: 'fr_FR', es: 'es_ES', it: 'it_IT', ja: 'ja_JP', ko: 'ko_KR', pt: 'pt_BR', zh: 'zh_CN' }
const binPath = (ctx: Ctx) => path.join(ctx.cfg.dataRoot, 'bin', 'boathouse-speech')

// ponytail: one compile at a time per process; concurrent callers share it
let building: Promise<void> | null = null

export function appleTranscriber(ctx: Ctx, deps: AppleDeps = {}): Transcriber {
  const exec = deps.execFile ?? defaultExec, exists = deps.exists ?? fs.existsSync, compile = deps.compile ?? defaultCompile
  const bin = binPath(ctx)
  const ensureBinary = async () => {
    if (exists(bin)) return
    building ??= (async () => {
      if (!exists(SWIFTC)) throw new VoiceError(502, 'provider', 'Needs Xcode or the Command Line Tools to build the speech helper.')
      fs.mkdirSync(path.dirname(bin), { recursive: true })
      const tmp = `${bin}.building`
      try { await compile(SRC, tmp); fs.renameSync(tmp, bin) } catch (e) {
        fs.rmSync(tmp, { force: true })
        throw e instanceof VoiceError ? e : new VoiceError(502, 'provider', 'Could not build the speech helper.')
      }
    })().finally(() => { building = null })
    await building
  }
  const run = async (a: { bytes: Buffer; mime: string }, language: string | undefined) => {
    if (!a.bytes.length) return { text: '' }
    const ext = EXT[a.mime.split(';')[0]!.trim().toLowerCase()] ?? 'wav'
    const base = path.join(os.tmpdir(), `boathouse-${randomUUID()}`), made: string[] = []
    try {
      await ensureBinary()
      let input = `${base}.${ext}`
      made.push(input)
      fs.writeFileSync(input, a.bytes)
      if (ext === 'webm' || ext === 'ogg') { // AVAudioFile reads the rest natively
        const ff = findFfmpeg()
        if (!ff) throw new VoiceError(502, 'provider', 'Apple dictation needs ffmpeg for this audio format. brew install ffmpeg')
        const out = `${base}.wav`
        made.push(out)
        await exec(ff, ['-y', '-i', input, '-ar', '16000', '-ac', '1', '-f', 'wav', out], { timeout: 60_000, maxBuffer: 1024 * 1024 })
        input = out
      }
      let stdout: string
      try { ({ stdout } = await exec(bin, [input, LOCALES[language ?? 'en'] ?? 'en_US'], { timeout: 60_000, maxBuffer: 1024 * 1024 })) } catch (e) { stdout = String((e as { stdout?: unknown }).stdout ?? '') } // the helper reports its error on stdout, exit 1
      let j: { text?: unknown; error?: unknown } = {}
      try { j = JSON.parse(stdout.trim().split('\n').pop() ?? '') } catch { /* falls through */ }
      if (typeof j.text === 'string') return { text: j.text }
      throw new VoiceError(502, 'provider', typeof j.error === 'string' ? j.error : 'Apple dictation failed. Try again.')
    } catch (e) {
      throw e instanceof VoiceError ? e : new VoiceError(502, 'provider', 'Apple dictation failed. Try again.')
    } finally { for (const f of made) fs.rmSync(f, { force: true }) }
  }
  return { partial: (a, o = {}) => run(a, o.language), transcribe: (a, o = {}) => run(a, o.language) }
}

const NEEDS_MAC = 'Needs a Mac on macOS 26 or later'
export const appleProvision = (deps: AppleDeps = {}): Provision<'transcriber'> => ({
  slot: 'transcriber', id: 'apple', label: 'Apple (on-device)', description: 'macOS speech recognition. No key, works offline.',
  impl: (ctx) => appleTranscriber(ctx, deps),
  status: (ctx) => {
    const exists = deps.exists ?? fs.existsSync
    if ((deps.platform ?? process.platform) !== 'darwin' || Number.parseInt(deps.release ?? os.release(), 10) < 25) return { state: 'needs_connection', hint: NEEDS_MAC } // macOS 26 = Darwin 25
    if (!exists(binPath(ctx)) && !exists(SWIFTC)) return { state: 'needs_connection', hint: 'Needs Xcode or the Command Line Tools to build the speech helper' }
    return { state: 'ready' }
  },
})
