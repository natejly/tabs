// Electron wiring for appleSpeech.ts: where the helper lives, how it is run, and the IPC channels. Settings only choose whether the Voice page uses it; nothing here reaches another app.
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import { createAppleSpeech, supportsAppleSpeech } from './appleSpeech'
import { restartAudioService } from './audioService'
import type { IpcHandle } from './ipc'
import { getAppleSpeech, setAppleSpeech } from './local-settings'

const CHANNELS = ['audio:restartService', 'appleSpeech:available', 'appleSpeech:prepare', 'appleSpeech:transcribe', 'appleSpeech:getSettings', 'appleSpeech:setSettings']
const NAME = 'boathouse-apple-speech'

/** Registers the Apple speech channels. Returns the unregister function. */
export function installAppleSpeech(d: { handle: IpcHandle }): () => void {
  const ok = supportsAppleSpeech(process.platform, release()) && process.env.BOATHOUSE_E2E !== '1'
  const helper = (): string | undefined => {
    if (!ok) return undefined
    const p = app.isPackaged ? join(process.resourcesPath ?? '', 'bin', NAME) : join(__dirname, '../../resources/native', NAME)
    return existsSync(p) ? p : undefined
  }
  const speech = createAppleSpeech({
    helper,
    run: (bin, args, timeoutMs) => new Promise((resolve) => {
      execFile(bin, args, { timeout: timeoutMs, maxBuffer: 1_000_000, encoding: 'utf8' }, (err, stdout) => {
        if (!err) return resolve({ code: 0, stdout })
        const e = err as NodeJS.ErrnoException & { killed?: boolean }
        resolve(e.killed ? 'timeout' : typeof e.code === 'number' ? { code: e.code, stdout } : 'error')
      })
    }),
    tempWav: async (bytes) => {
      const dir = mkdtempSync(join(tmpdir(), 'tabs-apple-speech-')) // 0700, owner only
      const path = join(dir, 'clip.wav')
      writeFileSync(path, bytes, { mode: 0o600 })
      chmodSync(path, 0o600)
      return { path, done: () => rmSync(dir, { recursive: true, force: true }) }
    },
  })
  const h = d.handle
  h('audio:restartService', () => restartAudioService())
  h('appleSpeech:available', () => speech.available())
  h('appleSpeech:prepare', (locale) => speech.prepare(String(locale ?? '').slice(0, 64)))
  h('appleSpeech:transcribe', (locale, pcm) => speech.transcribe(String(locale ?? '').slice(0, 64), pcm instanceof Uint8Array ? pcm : new Uint8Array(0)))
  h('appleSpeech:getSettings', () => getAppleSpeech())
  h('appleSpeech:setSettings', (patch) => setAppleSpeech(patch))
  return () => { for (const c of CHANNELS) ipcMain.removeHandler(c) }
}
