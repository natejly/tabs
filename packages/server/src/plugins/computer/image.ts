import { existsSync } from 'node:fs'
import path from 'node:path'
import type { BoxImageInfo } from '@boathouse/protocol'
import { DISPLAY_BOX_IMAGE } from './docker.js'
import { exec, type Exec } from './runtime.js'

/** The box image's Dockerfile folder: staged beside the app's resources when packaged, the source tree otherwise. */
export const boxContext = (env: NodeJS.ProcessEnv = process.env, here: string = import.meta.dirname): string =>
  env.BOATHOUSE_RESOURCES ? path.join(env.BOATHOUSE_RESOURCES, 'docker/box-display') : path.resolve(here, '../../../docker/box-display')

const STEP = /(?:^Step |\[(?:[^\]/]*\s)?)(\d+)\/(\d+)\]?/
const BUILD_MS = 30 * 60_000
const KEEP = 40

/** Builds the box image once per tag on the chosen runtime; progress lives in memory for the UI. */
export function createImageBuilder(o: { exec?: Exec; context?: () => string; exists?: (p: string) => boolean; tag?: string } = {}) {
  const run = o.exec ?? exec, tag = o.tag ?? DISPLAY_BOX_IMAGE, context = o.context ?? boxContext, exists = o.exists ?? existsSync
  let s: BoxImageInfo = { state: 'idle', tag, lines: [] }
  let job: Promise<void> | undefined

  async function go(bin: string, force: boolean): Promise<void> {
    if (!force && (await run(bin, ['image', 'inspect', tag], { timeoutMs: 15_000 })).code === 0) { s = { state: 'ready', tag, lines: [] }; return }
    const dir = context()
    if (!exists(path.join(dir, 'Dockerfile'))) { s = { state: 'error', tag, lines: [], error: 'The Bot computer files are missing from this install. Reinstall Boathouse.' }; return }
    s = { state: 'building', tag, lines: [] }
    const r = await run(bin, ['build', '-t', tag, dir], {
      timeoutMs: BUILD_MS,
      onLine: (l) => {
        s.lines.push(l)
        if (s.lines.length > KEEP) s.lines.shift()
        const m = STEP.exec(l)
        if (m && Number(m[1]) >= (s.step ?? 0)) { s.step = Number(m[1]); s.steps = Number(m[2]) }
      },
    })
    if (r.code === 0) s = { ...s, state: 'ready' }
    else s = { ...s, state: 'error', error: r.code === null ? 'Building took longer than 30 minutes and was stopped.' : (r.combined.trim().split('\n').pop()?.trim() || `Build failed (exit ${r.code}).`) }
  }

  return {
    get: (): BoxImageInfo => ({ ...s, lines: [...s.lines] }),
    /** Idempotent: while a check or build runs, callers share it. `force` rebuilds even if the image exists. */
    ensure: (bin: 'docker' | 'container', force = false): Promise<void> =>
      (job ??= go(bin, force).catch((e) => { s = { state: 'error', tag, lines: s.lines, error: e instanceof Error ? e.message : String(e) } }).finally(() => { job = undefined })),
  }
}
