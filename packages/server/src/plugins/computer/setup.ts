import { arch, release } from 'node:os'
import type { Hono } from 'hono'
import type { BoxRuntimeInfo, SetupBoxStatus } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'
import { rawCtx } from '../../rawctx.js'
import { createImageBuilder } from './image.js'
import { autoProvider, detect, exec, effectiveSandbox, installPlan, runInstall, startRuntime } from './runtime.js'

const images = createImageBuilder()
const op: { starting: boolean; startError?: string; install: 'idle' | 'installing' | 'done' | 'error'; installError?: string } = { starting: false, install: 'idle' }
let cached: { at: number; v: BoxRuntimeInfo[] } | undefined

export const underTest = (): boolean => offline() || !!process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))

const runtimes = async (fresh = false): Promise<BoxRuntimeInfo[]> => {
  if (!fresh && cached && Date.now() - cached.at < 3_000) return cached.v
  const v = await detect()
  cached = { at: Date.now(), v }
  return v
}

/** Bot computers are on for at least one Bot (and not turned off app-wide). Off by default, so a fresh install never touches a container runtime. */
export const computerWanted = (ctx: Ctx): boolean => !ctx.plugins.isOff('computer') && ctx.agents.list().some((a) => a.kind === 'bot' && ctx.plugins.idsFor(a).includes('computer'))

export const setupError = (): string | undefined => op.startError
const binOf = (id: string): 'docker' | 'container' => (id === 'apple-container' ? 'container' : 'docker')

export async function boxSetupStatus(ctx: Ctx): Promise<SetupBoxStatus> {
  const plan = installPlan()
  const darwin = Number(release().split('.')[0])
  return {
    enabled: computerWanted(ctx), runtimes: await runtimes(), chosen: effectiveSandbox(ctx.slots.chosen('sandbox')), starting: op.starting || op.install === 'installing', ...(op.startError ? { startError: op.startError } : {}),
    install: { how: plan.how, label: plan.label, state: op.install, ...(op.installError ? { error: op.installError } : {}) },
    image: images.get(), arch: arch(), ...(process.platform === 'darwin' && darwin >= 20 ? { macos: darwin >= 25 ? darwin + 1 : darwin - 9 } : {}),
  }
}

/** The runtime this server started (it was stopped before), so quitting can stop it again. */
let startedByTabs: BoxRuntimeInfo | undefined

let running: Promise<void> | undefined
/** Pick the runtime, start it if it is stopped, then make sure the box image exists. Owner actions only (the Setup buttons and gate.ts). `runtime: false` never starts one. Single flight; progress is read through `boxSetupStatus`. */
export function runSetup(ctx: Ctx, o: { rebuild?: boolean; runtime?: false } = {}): Promise<void> {
  if (offline()) return Promise.resolve() // sealed server: never starts the owner's runtime or builds an image
  return (running ??= (async () => {
    let rs = await runtimes(true)
    const pick = autoProvider(rs, ctx.settings.get().capabilities.sandbox)
    if (pick) rawCtx(ctx).settings.put({ capabilities: { ...ctx.settings.get().capabilities, sandbox: pick } }, 'owner') // kernel write; only reached from the owner-only /api/setup/box routes (and boot)
    const id = effectiveSandbox(ctx.slots.chosen('sandbox'))
    const r = rs.find((x) => x.id === id)
    if (!r?.installed) return
    if (!r.running) {
      if (o.runtime === false) return
      op.starting = true; op.startError = undefined
      try { op.startError = await startRuntime(r); if (!op.startError) startedByTabs = r } finally { op.starting = false }
      rs = await runtimes(true)
      if (op.startError) return
    }
    await images.ensure(binOf(id), o.rebuild)
  })().catch((e) => { op.starting = false; op.startError = e instanceof Error ? e.message : String(e) }).finally(() => { running = undefined }))
}

/** A box is about to start from the plain node image: build the display image in the background (the box still starts this turn). */
export const buildImageSoon = (kind: string): void => { if (!underTest()) void images.ensure(binOf(kind)) }

export function installRuntime(): void {
  if (offline() || op.install === 'installing') return
  const plan = installPlan()
  op.install = 'installing'; op.installError = undefined
  void runInstall(plan).then((err) => {
    op.install = err ? 'error' : 'done'; op.installError = err
    cached = undefined // installing is all the button said: starting is its own button
  })
}

export function setupRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/setup/box', async (c) => c.json(await boxSetupStatus(ctx)))
  app.post('/api/setup/box/start', async (c) => { const no = denyNonOwner(c); if (no) return no; void runSetup(ctx); return c.json(await boxSetupStatus(ctx)) })
  app.post('/api/setup/box/install', async (c) => { const no = denyNonOwner(c); if (no) return no; installRuntime(); return c.json(await boxSetupStatus(ctx)) })
  app.post('/api/setup/box/image', async (c) => { const no = denyNonOwner(c); if (no) return no; void runSetup(ctx, { rebuild: true, runtime: false }); return c.json(await boxSetupStatus(ctx)) })
}

/** Quit: stop a runtime Tabs started, but only a headless one (Colima, Apple containers) and only with no container left running. */
export async function stopStartedRuntime(): Promise<void> {
  const r = startedByTabs
  startedByTabs = undefined
  if (!r || (r.id !== 'apple-container' && r.flavor !== 'colima')) return
  const left = r.id === 'apple-container' ? await exec('container', ['ls'], { timeoutMs: 10_000 }) : await exec('docker', ['ps', '-q'], { timeoutMs: 10_000 })
  if (left.code !== 0 || (r.id === 'apple-container' ? left.stdout.trim().split('\n').length > 1 : left.stdout.trim())) return
  await (r.id === 'apple-container' ? exec('container', ['system', 'stop'], { timeoutMs: 60_000 }) : exec('colima', ['stop'], { timeoutMs: 60_000 }))
}
