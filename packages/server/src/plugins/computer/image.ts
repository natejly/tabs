import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { BoxImageInfo } from '@boathouse/protocol'
import { DISPLAY_BOX_IMAGE } from './docker.js'
import { exec, type Exec } from './runtime.js'

/** The box image's Dockerfile folder: staged beside the app's resources when packaged, the source tree otherwise. */
export const boxContext = (env: NodeJS.ProcessEnv = process.env, here: string = import.meta.dirname): string =>
  env.BOATHOUSE_RESOURCES ? path.join(env.BOATHOUSE_RESOURCES, 'docker/box-display') : path.resolve(here, '../../../docker/box-display')

// Apple's builder names the platform inside the bracket: `#18 [linux/arm64 13/14] RUN`.
const STEP = /(?:^Step |\[(?:[^\]]*\s)?)(\d+)\/(\d+)\]?/
const BUILD_MS = 30 * 60_000
const KEEP = 40
/** Apple's builder VM asks for Rosetta by default (`[build] rosetta = true`) and will not boot on a Mac without it. The image is arm64 and needs none. */
const NO_ROSETTA = /Rosetta is not installed/i
export const ROSETTA_HINT = "Apple's image builder wants Rosetta, which this Mac doesn't have. Either install Rosetta (softwareupdate --install-rosetta), or turn it off for builds: add a [build] section with rosetta = false to ~/.config/container/config.toml, then run container system stop and container system start. Then build again."

/** Builds the box image once per tag on the chosen runtime; progress lives in memory for the UI. */
export function createImageBuilder(o: { exec?: Exec; context?: () => string; exists?: (p: string) => boolean; tag?: string } = {}) {
  const run = o.exec ?? exec, tag = o.tag ?? DISPLAY_BOX_IMAGE, context = o.context ?? boxContext, exists = o.exists ?? existsSync
  let s: BoxImageInfo = { state: 'idle', tag, lines: [] }
  let job: Promise<void> | undefined

  async function go(bin: string, force: boolean): Promise<void> {
    if (!force && (await run(bin, ['image', 'inspect', tag], { timeoutMs: 15_000 })).code === 0) { s = { state: 'ready', tag, lines: [] }; return }
    const dir = context()
    if (!exists(path.join(dir, 'Dockerfile'))) { s = { state: 'error', tag, lines: [], error: 'The Bot computer files are missing from this install. Reinstall Tabs.' }; return }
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
    // Apple's builder is its own 2 GB VM (`buildkit`) and stays up after a build; stop it (its cache is kept). Best effort.
    if (bin === 'container') await run(bin, ['builder', 'stop'], { timeoutMs: 60_000 }).catch(() => undefined)
    if (r.code === 0) { s = { ...s, state: 'ready' }; return }
    // Apple containers: a build that fails (no builder, a package gone from the repos) falls back to an image Docker already has.
    if (bin === 'container' && r.code !== null && (await importFromDocker())) return
    s = { ...s, state: 'error', error: r.code === null ? 'Building took longer than 30 minutes and was stopped.' : NO_ROSETTA.test(r.combined) ? ROSETTA_HINT : (r.combined.trim().split('\n').pop()?.trim() || `Build failed (exit ${r.code}).`) }
  }

  /** `docker save` to a temp tar, `container image load` it. True when the image is then known to Apple's runtime. Progress goes to the same lines the build uses. */
  async function importFromDocker(): Promise<boolean> {
    if ((await run('docker', ['image', 'inspect', tag], { timeoutMs: 15_000 })).code !== 0) return false
    const note = (l: string) => { s.lines.push(l); if (s.lines.length > KEEP) s.lines.shift() }
    const dir = mkdtempSync(path.join(tmpdir(), 'box-image-')), tar = path.join(dir, 'image.tar')
    try {
      note('The build failed. Copying the image from Docker instead...')
      const saved = await run('docker', ['save', '-o', tar, tag], { timeoutMs: BUILD_MS, onLine: note })
      if (saved.code !== 0) return false
      note('Loading it into Apple containers...')
      const loaded = await run('container', ['image', 'load', '--input', tar], { timeoutMs: BUILD_MS, onLine: note })
      if (loaded.code !== 0) return false
      if ((await run('container', ['image', 'inspect', tag], { timeoutMs: 15_000 })).code !== 0) return false
      s = { ...s, state: 'ready' }
      return true
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }

  return {
    get: (): BoxImageInfo => ({ ...s, lines: [...s.lines] }),
    /** Idempotent: while a check or build runs, callers share it. `force` rebuilds even if the image exists. */
    ensure: (bin: 'docker' | 'container', force = false): Promise<void> =>
      (job ??= go(bin, force).catch((e) => { s = { state: 'error', tag, lines: s.lines, error: e instanceof Error ? e.message : String(e) } }).finally(() => { job = undefined })),
  }
}
