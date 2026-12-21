import { SETTINGS_PATHS } from '@boathouse/protocol'
import { log } from '../../log.js';
import { denyNonOwner, ownerDirect } from '../../auth.js'
import { z } from 'zod'
import type { BoxResponse, CredentialResponse, Machine, Principal } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { errMsg, HttpError } from '../../util.js'
import type { ToolDef, TurnState } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { controlFor } from './control.js'
import { createBoxBrowser } from './browser.js'
import { closeViewers, displayRoutes, displayUpgrades } from './display.js'
import { appleBackend, cliOnPath, containerInstalled, dockerBackend, wrapBackend, type ComputerBackend } from './backend.js'
import { boxName, containerCli, createDockerBox, dockerCli } from './docker.js'
import { createDockerDisplay } from './docker-display.js'
import { effectiveSandbox } from './runtime.js'
import { sandboxFor } from './sandbox.js'
import { buildImageSoon, computerWanted, runSetup, setupRoutes, stopStartedRuntime, underTest } from './setup.js'
import { capsOf } from '../../providers/caps.js'
import { computerFor, computerTool, forgetInput, releaseHeldKeys, type ScreenMode } from './tool.js'
import { FULL_BUDGET, lookBudget } from './pagemap.js'
import { forgetWindows, windowTool, windowToolFor } from './windows.js'
import { handoffTool } from './handoff.js'
import { desktopTool, desktopToolFor, haltDesktop, haltDesktopAgent } from './desktop.js'
import { deliveredIn, deliverTool } from './deliver.js'
import { offer, parseScan, scanScript } from './detect.js'
import { boxTools } from './tools.js'
import { jobTools } from './jobs.js'
import { boxLimits, boxRoutes, reapplyDock } from './boxes.js'
import { clearedOnReset, exposed, guarded } from './exposure.js'
import { diskFiles } from '../files/disk.js'
import { computerWidgets } from './widgets.js'
import { plainName } from '../files/widgets.js'

const mounts = (ctx: Ctx) => (id: string) => ctx.plugins.list().flatMap((p) => { try { return p.boxMounts?.(ctx, id) ?? [] } catch (e) { log.error('plugin', `[plugin ${p.id}] boxMounts failed: ${(e as Error).message}`); return [] } })

// One box manager per ctx (slot factory): it reads the ctx's configured image and the folders plugins mount into a Bot's box (`boxMounts`, e.g. ~/files).
const sandboxOf = (backend: ComputerBackend) => (ctx: Ctx) => {
  const raw = backend.kind === 'apple-container' ? containerCli : dockerCli
  const box = createDockerBox(ctx.cfg.boxImage, { backend, maxRunning: ctx.cfg.maxBoxes, mounts: mounts(ctx), onFallback: () => buildImageSoon(backend.kind), limits: boxLimits(ctx),
    onBlocked: (agentId, tool, path) => ctx.audit.log('chrome_exfil_blocked', agentId, { agentId, tool, path }), // tool and path only
    beforeStop: async (agentId) => { for (const m of ctx.plugins.list()) try { await m.beforeBoxStop?.(ctx, agentId) } catch { /* best effort */ } } })
  // The screen and the byte pipe to the box's loopback ports (VNC, DevTools) ride on the same container. No host ports are published.
  const display = createDockerDisplay({ box, run: wrapBackend(backend, raw), name: boxName, image: ctx.cfg.boxImage, bin: backend.bin, onReady: reapplyDock(ctx, box) })
  void box.adoptRunning?.().catch(() => {})
  // Snapshot copies of Bots that no longer exist; never other volumes, since another Tabs data folder may share this Docker.
  if (!underTest()) void box.removeOrphans?.(new Set(ctx.agents.list().map((a) => a.id)), { snapOnly: true }).catch(() => {})
  return clearedOnReset(ctx, Object.assign(box, { display, pipe: display.openPipe }))
}

// One Docker box manager per ctx: a saved `apple-container` choice off macOS resolves to this same instance (see the provision below), so two managers never fight over one daemon.
// CtxWeakMap: a proxied plugin ctx must reach the same box (the rawctx.test guard was red on build)
const dockerBox = (() => { const m = new CtxWeakMap<ReturnType<ReturnType<typeof sandboxOf>>>(); return (ctx: Ctx) => m.get(ctx) ?? (m.set(ctx, sandboxOf(dockerBackend)(ctx)), m.get(ctx)!) })()
const onMac = () => process.platform === 'darwin'

/** Is the docker CLI on PATH? Status is read on every render and turn; `cliOnPath` caches the answer for 30 s. */
export const dockerInstalled = (): boolean => cliOnPath('docker')

const SETUP = `Open ${SETTINGS_PATHS.botComputerSetup} to set up Bot computers.`
const APPLE_MISSING = `Apple containers aren't installed. ${SETUP}`

/** Turns that ran a box tool: only those can have left files behind, so only those pay for the end-of-turn scan. */
const usedBox = new WeakSet<TurnState>()
const marked = (t: ToolDef): ToolDef => guarded({ ...t, run: (i, c) => (usedBox.add(c.turn), t.run(i, c)) })

const base = [...boxTools, deliverTool].map(marked)
const SHORT = (names: string[]) => (names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', '))

/** How this turn's model reads the screen. `full`: it reads images and screenshots in tool results reach it (both are capability data: Claude's rows are true; Cursor and grok are `imageResults: false` until a live round trip passes, so an owner vision flag alone cannot flip them). `tree`: every other model reads the screen as text. No model named means the provider's own row. Never a provider name here: the data decides. */
export function screenMode(provider: string, model?: string): { mode: ScreenMode; budget: number } {
  const c = capsOf(model || `${provider}:`)
  return { mode: c.vision && c.imageResults ? 'full' : 'tree', budget: lookBudget(c.contextWindow) }
}

const treeTools = new Map<number, ToolDef[]>()
const fullTools = new Map<number, ToolDef[]>()
/** The tool list for a mode (memoised by budget, so each model's snapshot key is stable). Tree: no `box_view_image` (a picture it cannot be shown), text-only window and desktop tools. */
function screenTools(mode: ScreenMode, budget: number): ToolDef[] {
  const memo = mode === 'tree' ? treeTools : fullTools
  let list = memo.get(budget)
  if (!list) {
    const shell = mode === 'tree' ? base.filter((t) => t.name !== 'box_view_image') : base
    memo.set(budget, (list = [...shell, ...jobTools.map(guarded), guarded(computerFor(mode, budget)), guarded(windowToolFor(mode)), handoffTool, desktopToolFor(mode)]))
  }
  return list
}

const computer: PluginManifest = {
  id: 'computer',
  capabilities: ['box', 'host_shell'], // host_shell: agent_desktop is a host_* surface (per-chat Mac card, Skip re-ask); the box tools' surfaces are not
  name: 'Bot computers (containers)',
  icon: 'terminal',
  version: '1.1.0',
  description: "The Bot's own Linux computer: shell, files, a screen you can watch, and delivering what it makes",
  tools: [...base, ...jobTools.map(guarded), guarded(computerTool), guarded(windowTool), handoffTool, desktopTool],
  // `computer` is an ordinary function tool, so any model that calls tools can drive it. One that takes images in tool results gets screenshots plus the maps (`full`, the manifest list); every other model gets the same tool in `tree` mode, reading the screen as text and acting by element. Which one comes from capability data (see screenMode). A window too small for the full 8000-token map list asks smaller pictures.
  forProvider: (provider, _ctx, _agent, _readOnly, model) => {
    const { mode, budget } = screenMode(provider, model)
    return mode === 'full' && budget >= FULL_BUDGET ? {} : { tools: screenTools(mode, budget) }
  },
  hot: ['box_shell', 'box_read_file', 'box_view_image', 'box_write_file', 'box_edit_file', 'box_list_directory', 'deliver'],
  outbound: ['agent_desktop'],
  // Screenshots show web pages: reading one taints the turn like web_fetch does.
  untrusted: ['computer', 'computer_window', 'agent_desktop'],
  // Off by default: no container runtime, image build or box tools until the owner turns it on (per Bot, Settings › Connections). Saved Bot lists are never rewritten, so Bots that already have it keep it.
  defaultEnabled: false,
  coreSection: 'Computers', // listed under Core in Settings; keeps its own per-Bot switch
  requires: 'box',
  collections: ['computer_boxes'],
  consumes: ['sandbox'],
  provides: [
    { slot: 'sandbox', id: 'docker', label: 'Docker (local)', description: 'A Linux container on this computer', impl: dockerBox,
      status: () => (dockerInstalled() ? { state: 'ready' } : { state: 'needs_connection', hint: SETUP }) },
    { slot: 'sandbox', id: 'apple-container', label: 'Apple containers', description: 'One lightweight Linux VM per Bot, via Apple\'s container CLI', impl: (ctx) => (onMac() ? sandboxOf(appleBackend)(ctx) : dockerBox(ctx)),
      // Off macOS the CLI cannot exist; a setting copied over from a Mac runs on Docker instead of failing.
      status: () => (!onMac() ? (dockerInstalled() ? { state: 'ready' } : { state: 'needs_connection', hint: SETUP }) : containerInstalled() ? { state: 'ready' } : { state: 'needs_connection', hint: APPLE_MISSING }) },
    { slot: 'browser', id: 'box', label: "Chromium in the Bot's computer", impl: (ctx) => createBoxBrowser((id) => sandboxFor(ctx, id)),
      status: (ctx) => {
        const apple = effectiveSandbox(ctx.slots.chosen('sandbox')) === 'apple-container'
        if (apple) return containerInstalled() ? { state: 'ready' } : { state: 'needs_connection', hint: APPLE_MISSING }
        return dockerInstalled() ? { state: 'ready' } : { state: 'needs_connection', hint: `The browser runs in the Bot's computer. ${SETUP}` }
      } },
  ],
  // First run: start the runtime and build the box image without a terminal. Skipped under tests, like the health check.
  start: (ctx) => {
    // The wait is in memory and gone after a restart; its card would stay active (and polled) forever.
    for (const r of ctx.db.prepare("SELECT entry_id FROM entries WHERE kind='widget' AND json_extract(data,'$.body.type')='computer.handoff' AND json_extract(data,'$.body.state')='active'").all() as { entry_id: string }[]) ctx.tx.update(r.entry_id, { state: 'done' })
    diskFiles(ctx).ambient = (ref) => (ref.shared ? undefined : exposed(ctx, ref.id)[0]) // files the box writes with no turn running carry what it has been exposed to
    if (underTest()) return () => {}
    const t = setTimeout(() => { if (computerWanted(ctx)) void runSetup(ctx) }, 5_000) // checked at fire time: nothing starts while no Bot has computers on
    t.unref()
    // Quit: idle boxes stop (a running VM keeps eating memory after Tabs is gone), then a runtime this server started. Busy boxes stay.
    return async () => {
      clearTimeout(t)
      try { await ctx.slots.get('sandbox', {}).stopIdle?.() } catch { /* best effort: no runtime, or not ready */ }
      await stopStartedRuntime().catch(() => {})
    }
  },
  settings: { fields: [{ key: 'agentDesktop', kind: 'toggle', label: 'Native Mac control (prototype)', desc: 'Lets a Bot read and operate apps on your Mac through agent-desktop, under your normal Mac approvals. Sends always ask.', default: false }] },
  halt: () => haltDesktop(), // start() only schedules first-run runtime setup and the image build, which is not agent work; Stop all kills in-flight agent_desktop calls
  haltAgent: (_ctx, id) => haltDesktopAgent(id),
  client: { ios: 'bespoke' }, // iOS draws the handoff card itself (EntryRow HandoffCard) and builds newfiles/delivered via WidgetCards.custom: no `cards` here
  // ponytail: resets the Bot's chosen sandbox only; a box left on another provider after a switch is not reaped.
  upgrades: displayUpgrades,
  // Prompt bytes stay as they were: the how-to lives in the tool description, and this block appears only after the owner took the screen.
  context(ctx, agent, has) {
    if (!has('computer')) return undefined
    const ctl = controlFor(ctx)
    if (ctl.takenSinceAction(agent.id) === undefined) return undefined
    const note = ctl.noteFor(agent.id)
    const base = 'The owner took control of your screen since you last acted. Take a fresh screenshot before you act.'
    return note ? `${base}\nThe owner left a note: ${note}` : base
  },
  onAgentDelete: (ctx, id) => {
    closeViewers(id, 'Bot deleted')
    forgetInput(id)
    forgetWindows(id)
    const agent = ctx.agents.get(id)
    if (agent?.kind === 'bot') void Promise.resolve().then(() => ctx.slots.get('sandbox', { agent }).reset(id)).catch(() => {})
  },
  routes(app, ctx) {
    displayRoutes(app, ctx)
    setupRoutes(app, ctx)
    boxRoutes(app, ctx)
    // Paired computers (the bridge): list them, and mint daemon credentials.
    app.get('/api/machines', (c) => c.json(ctx.bridge.listMachines() satisfies Machine[]))
    /** Only the real owner token may name any machine; a paired computer (limited or owner-grant) mints only its own daemon credential. */
    app.post('/api/uc/credential', async (c) => {
      const b = z.object({ machineId: z.string().min(1).max(200), label: z.string().max(200) }).parse(await c.req.json())
      const who = c.get('principal' as never) as Principal
      const own = who.kind === 'device' ? who.deviceId : who.via
      if (own !== undefined && (b.machineId !== own || (who.kind === 'device' && who.platform === 'ios'))) return c.json({ error: 'A device can only mint its own credential, and a phone has no use for one' }, 403)
      // Home status is a property of the stored credential: only the owner token used directly over loopback makes one, never a paired device and never the connection a daemon later says hello from.
      return c.json({ credential: ctx.bridge.mintCredential(b.machineId, b.label, ownerDirect(c)) } satisfies CredentialResponse)
    })
    const answer = async (id: string, act?: 'reset' | 'stop'): Promise<BoxResponse> => {
      const agent = ctx.agents.get(id)
      const provider = effectiveSandbox(ctx.slots.chosen('sandbox', agent))
      if (act) {
        if (agent?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
        const box = ctx.slots.get('sandbox', { agent })
        // Held keys, element numbers and window ids die with the box's processes.
        forgetInput(id)
        forgetWindows(id)
        if (act === 'reset') {
          try { await box.reset(id) } catch (e) { throw e instanceof HttpError ? e : new HttpError(503, errMsg(e)) }
          ctx.audit.log('box_reset', id, { agentId: id })
        } else {
          closeViewers(id, 'stopped')
          if (controlFor(ctx).stop(id)) ctx.audit.log('display_control', id, { agentId: id, on: false, reason: 'stopped' })
          try { await box.stop?.(id) } catch (e) { throw e instanceof HttpError ? e : new HttpError(503, errMsg(e)) }
          ctx.audit.log('box_stop', id, { agentId: id })
        }
        return { state: await box.state(id), provider, label: box.label(id) }
      }
      if (agent?.kind !== 'bot') return { state: 'absent', provider, label: '' }
      if (ctx.slots.status('sandbox', { agent }).state !== 'ready') return { state: 'unavailable', provider, label: '' }
      const box = ctx.slots.get('sandbox', { agent })
      return { state: await box.state(id), provider, label: box.label(id) }
    }
    app.get('/api/agents/:id/box', async (c) => c.json(await answer(c.req.param('id'))))
    app.post('/api/agents/:id/box/reset', async (c) => denyNonOwner(c) ?? c.json(await answer(c.req.param('id'), 'reset')))
    app.post('/api/agents/:id/box/stop', async (c) => denyNonOwner(c) ?? c.json(await answer(c.req.param('id'), 'stop')))
  },
  widgets: computerWidgets,
  guide: "Your files folder is also /home/box/files (~/files) in your computer, so shell and code see what the file tools see; crew files are not there, use the file tools. Attachments the owner sent are copied to ~/files/.attachments/<id>/ in your computer, never on the owner's Mac. Files you make in your computer are invisible to the owner until you call deliver. When you finish something the owner asked for, deliver it. Don't just say where it is.",
  /** Quiet card for files the Bot made but did not deliver. One find, no daemon; skipped when the box is not running. */
  async turnEnd(ctx, t, turn, { finalText, startedAt, signal }) {
    const id = t.agent.id
    // A key the Bot left down must not carry into the next turn, whether or not it used the box this turn otherwise.
    await releaseHeldKeys(ctx, id)
    forgetWindows(id)
    if (!usedBox.has(turn)) return
    const box = ctx.slots.get('sandbox', { agent: t.agent })
    if ((await box.state(id)) !== 'running' || !ctx.plugins.idsFor(t.agent).includes('files')) return
    const r = await box.exec(id, scanScript((Date.now() - startedAt) / 1000), { timeoutSec: 15, signal })
    const found = offer(parseScan(r.output), finalText, deliveredIn(turn))
    if (!found.length) return
    const files = found.map((f) => ({ path: f.path, name: plainName(f.path.split('/').pop()!), size: f.size }))
    const source = [...turn.sources][0]
    const data = { bot: t.agent.name, files, ...(source ? { source } : {}) }
    const n = files.length
    const fallback = `${n} new file${n === 1 ? '' : 's'} in ${t.agent.name}'s computer: ${SHORT(files.map((f) => f.name))}`
    ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId: 'computer', type: 'computer.newfiles', data: computerWidgets['computer.newfiles']!.parse(data), fallback, state: 'active' }, t.author)
  },
}
export default computer
