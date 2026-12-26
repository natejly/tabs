import fs from 'node:fs'
import { deprioritize } from '@boathouse/protocol/priority'
import { parseEnviron } from './ports.js'

export const io = {
  platform: process.platform as NodeJS.Platform,
  /** This process's direct children. */
  children: (): number[] => fs.readdirSync('/proc/self/task').flatMap((t) => { try { return fs.readFileSync(`/proc/self/task/${t}/children`, 'utf8').split(' ').filter(Boolean).map(Number) } catch { return [] } }),
  environ: (pid: number): string => { try { return fs.readFileSync(`/proc/${pid}/environ`, 'utf8') } catch { return '' } },
  lower: (pid: number): void => deprioritize(pid),
}

/** The Agent SDK starts Claude itself and does not say which process it is: on Linux it is found by the session id in its environment, soon after the start. */
export function lowerSession(id: string, after = [300, 2000]): void {
  if (io.platform !== 'linux') return
  const [ms, ...rest] = after
  if (ms === undefined) return
  setTimeout(() => {
    let found = false
    try { for (const pid of io.children()) if (parseEnviron(io.environ(pid)) === id) { io.lower(pid); found = true } } catch { /* no /proc */ }
    if (!found) lowerSession(id, rest)
  }, ms).unref()
}
