import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after } from 'node:test'
import { fileURLToPath } from 'node:url'

// Real servers on throwaway folders, for the data folder's lock (datalock*.test.ts).
export const serverDir = fileURLToPath(new URL('..', import.meta.url))
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** What a server logs while it waits for the one that has its folder. */
export const waited = /another server is using this data folder; waiting/

const tmp: string[] = []
const kids: ChildProcess[] = []
after(async () => {
  for (const k of kids) if (k.exitCode === null && k.signalCode === null) { const gone = new Promise((r) => k.once('exit', r)); k.kill('SIGKILL'); await gone }
  for (const d of tmp) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })
})
export const folder = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'datalock-')); tmp.push(d); return d }

export interface Run { child: ChildProcess; /** Everything it printed. */ out: () => string; exit: Promise<number | null> }
/** Starts a server on `root` as whoever runs it would, without waiting for it to answer. */
export function boot(root: string, port: number, args = ['--import', 'tsx', 'src/main.ts'], env: Record<string, string> = {}): Run {
  const child = spawn('node', args, { cwd: serverDir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(port), BOATHOUSE_DATA_ROOT: root, HOME: root, BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_NO_DAEMON: '1', ...env } })
  kids.push(child)
  let out = ''
  for (const s of [child.stdout!, child.stderr!]) s.on('data', (b: Buffer) => { out += b })
  return { child, out: () => out, exit: new Promise((r) => child.once('exit', (code) => r(code))) }
}
export const answers = async (port: number): Promise<boolean> => { try { return (await fetch(`http://127.0.0.1:${port}/health`)).ok } catch { return false } }
