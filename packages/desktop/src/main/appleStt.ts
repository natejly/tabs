// On-device Apple speech for voice calls (macOS). The renderer keeps the mic (echo-cancelled) and streams PCM here;
// the boathouse-stt helper (an app bundle, so TCC reads its speech-usage string) runs SFSpeechRecognizer on device.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { AppleSttEvent } from '@boathouse/protocol'
import { createBinaryResolver } from './sck'
import { parseSttLine, sttFrame } from './appleSttWire'

const run = promisify(execFile)
const SWIFTC = '/usr/bin/swiftc'

/** Resolver for a helper shipped as boathouse-<name>.app (an app bundle, so TCC reads its usage strings). */
export function bundleBins(name: 'stt' | 'act', missing: string, buildError: string) {
  const exe = `boathouse-${name}.app/Contents/MacOS/boathouse-${name}`
  return createBinaryResolver({
    shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'bin', exe)] : [join(__dirname, '../../resources/native', exe)]).find(existsSync),
    out: join(app.getPath('userData'), 'bin', exe),
    src: join(__dirname, `../../native/${name}/main.swift`),
    exists: existsSync,
    hasSwiftc: async () => { try { await run(SWIFTC, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
    compile: async (from, dest) => {
      await run(SWIFTC, ['-O', '-swift-version', '5', ...(name === 'act' ? [join(dirname(from), 'common.swift')] : []), from, '-o', dest], { timeout: 120_000 })
      copyFileSync(join(dirname(from), 'Info.plist'), join(dirname(dest), '..', 'Info.plist'))
    },
    rename: renameSync,
    mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
    missing,
    buildError,
  })
}
export const sttBins = () => bundleBins('stt', 'Apple speech needs the local helper, and swiftc was not found.', 'Could not build the boathouse-stt helper.')

export function createAppleSttHost(send: (e: AppleSttEvent) => void) {
  const bins = sttBins()
  let child: ChildProcess | null = null
  const close = () => { const c = child; child = null; if (c) { try { c.stdin?.end() } catch { /* gone */ } } }
  return {
    async open(): Promise<boolean> {
      if (process.platform !== 'darwin' || process.env.BOATHOUSE_E2E === '1') return false
      if (child) return true
      let bin: string
      try { const r = await bins.resolve(); if (!r) return false; bin = r } catch { return false }
      const c = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'] })
      child = c
      let buf = ''
      c.stdout?.on('data', (d: Buffer) => {
        buf += d.toString()
        for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const e = parseSttLine(buf.slice(0, i)); buf = buf.slice(i + 1); if (e) send(e) }
      })
      c.stdin?.on('error', () => {})
      c.on('error', () => { if (child === c) child = null; send({ t: 'exit' }) })
      c.on('exit', () => { if (child === c) child = null; send({ t: 'exit' }) })
      return true
    },
    send(kind: 'S' | 'A' | 'C' | 'D' | 'M', payload?: Uint8Array) { const s = child?.stdin; if (s && s.writable) s.write(sttFrame(kind, payload)) },
    close,
  }
}
