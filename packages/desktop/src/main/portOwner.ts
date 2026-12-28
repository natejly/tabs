import { execFile } from 'node:child_process'
import { readlinkSync } from 'node:fs'
import { connect } from 'node:net'
import { basename } from 'node:path'
import { promisify } from 'node:util'

// Which program has a port of this computer. Only for what the owner is told.

const run = async (cmd: string, args: string[]): Promise<string> => {
  try { return (await promisify(execFile)(cmd, args, { timeout: 2000 })).stdout } catch (e) { return String((e as { stdout?: unknown }).stdout ?? '') } // lsof exits 1 when it finds nothing
}

/** The program that listens on `port`, `not` aside. Undefined when the system does not tell: another user's program, or a Linux without lsof and ss. */
export async function listenerOn(port: number, not?: number): Promise<{ pid: number; name: string } | undefined> {
  const linux = process.platform === 'linux'
  let out = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'])
  if (!out && linux) out = await run('ss', ['-ltnpH', `sport = :${port}`])
  const pid = [...out.matchAll(/^p(\d+)$|\bpid=(\d+)/gm)].map((m) => Number(m[1] ?? m[2])).find((p) => p !== not)
  if (!pid) return undefined
  let exe = ''
  try { if (linux) exe = readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '') } catch { /* gone, or not ours */ } // ps cuts names at 15 letters there
  const name = basename(exe || (await run('ps', ['-p', String(pid), '-o', 'comm='])).trim())
  return name ? { pid, name } : undefined
}

/** Does anything accept connections where our server listens, whatever it speaks? */
export const listening = (port: number): Promise<boolean> => new Promise((done) => {
  const s = connect({ port, host: '127.0.0.1', timeout: 1000 })
  const end = (yes: boolean) => { s.destroy(); done(yes) }
  s.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false))
})
