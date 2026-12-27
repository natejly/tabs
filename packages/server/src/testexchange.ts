import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { TestContext } from 'node:test'

// For tests of folders that a Bot's process can change while the server works in them.

const LOOP = `
import ctypes, os, sys
c = ctypes.CDLL(None, use_errno=True); os.chdir(sys.argv[1])
names = [x.encode() for x in sys.argv[2:]]; pairs = list(zip(names[::2], names[1::2])); said = False
while True:
    for a, b in pairs:
        if c.renameat2(-100, a, -100, b, 2):
            if ctypes.get_errno() in (22, 38): sys.exit(3)
        elif not said: said = True; print('go', flush=True)
`
/** Another process keeps exchanging each pair of names in `dir` until the function this gives is called. Undefined where that cannot be done (only Linux with python3 can). */
export async function exchanging(t: TestContext, dir: string, pairs: [string, string][]): Promise<(() => Promise<void>) | undefined> {
  if (process.platform !== 'linux') return undefined
  const p = spawn('python3', ['-c', LOOP, dir, ...pairs.flat()], { stdio: ['ignore', 'pipe', 'ignore'] })
  const over = new Promise<void>((res) => { p.once('error', () => res()); p.once('exit', () => res()) })
  const stop = (): Promise<void> => { p.kill('SIGKILL'); return over }
  t.after(stop)
  return new Promise((res) => { p.stdout.once('data', () => res(stop)); void over.then(() => res(undefined)) })
}

/** `n` folders `d0..` next to as many links `l0..` to `target`, put in place at `at` whole. The pairs to exchange are relative to `base`. */
export function plantPairs(base: string, at: string, target: string, n = 60): [string, string][] {
  const seed = path.join(base, `.seed-${process.pid}`)
  for (let i = 0; i < n; i++) { fs.mkdirSync(path.join(seed, `d${i}`, 'deep'), { recursive: true }); fs.symlinkSync(target, path.join(seed, `l${i}`)) }
  fs.renameSync(seed, at)
  const rel = path.relative(base, at)
  return Array.from({ length: n }, (_, i) => [path.join(rel, `d${i}`), path.join(rel, `l${i}`)])
}

type FsName = 'lstatSync' | 'readdirSync' | 'readFileSync' | 'realpathSync'
/** Runs `act` right after the server has looked at `file` (or at any 'open file') with `fn` for the `nth` time: a check is over and its answer is not used yet. What it gives ends this, and says whether it came to that. */
export function rightAfter(t: TestContext, fn: FsName, file: string, act: () => void, nth = 1): () => boolean {
  const own = fs[fn] as (...a: unknown[]) => unknown
  const m = t.mock.method(fs, fn, (...a: unknown[]) => {
    const r = own.apply(fs, a)
    if ((typeof a[0] === 'number' ? 'open file' : String(a[0])) === file && nth-- === 1) { m.mock.restore(); act() }
    return r
  })
  return () => { m.mock.restore(); return nth <= 0 }
}
/** `name` is now a link to `target`; what had the name is at `name` + "-was". */
export const linkInstead = (name: string, target: string): void => { fs.renameSync(name, `${name}-was`); fs.symlinkSync(target, name) }
