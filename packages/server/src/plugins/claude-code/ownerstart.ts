import { CODE_BYPASS_MODE, CODE_ENGINES, CODE_ENGINE_LABELS, CODE_MODES, CODE_WORKFLOW_WHY, decidesSentence, engineLabel, startModeFor, type CodeEngineId, type CodeEngineView, type CodeStartRes } from '@tabs/protocol'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { ownerSeen } from '../../ownerseen.js'
import { denyCli, denyNonOwner, isCli } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { adopt, resolve, STAGE } from './attach.js'
import { assemble } from './attachmap.js'
import { assertAttended } from './attended.js'
import { AUTO_MACHINE, place } from './place.js'
import { claudeCli, engineChanged } from './clistate.js'
import { addBot } from './control.js'
import { engineFor, registeredEngine, type EngineStatus } from './engines.js'
import { CODE_ATTACH_LIMITS, SCRATCH_REPO } from '@tabs/protocol'
import { REF_OK } from './git.js'
import { beginSetup, SETUP_ID } from './wtsetup.js'
import { ownerEnv } from './claudemodel.js'
import { create, defaultWorkspace, liveRec, save } from './runner.js'
import { approveSkipped } from './prompts.js'
import { control } from './sessionctl.js'
import { redactSecrets } from '../../redact.js'
import { isServerMachine, machineLabel, resolveMachine } from './machines.js'
import { missingOn, remoteBinOf, remoteBinPath } from './remoteengine.js'
import { linkMachine } from './autolink.js'
import { confirmLink } from './automove.js'
import { denyPhone } from './ownerphone.js'
import { peerForMachine, startOnPeer } from './peers.js'
import { addRepo, repoMachine } from './repos.js'
import { unskippable } from './startmode.js'
import { config, repoOf, sessions, type Rec } from './store.js'
import { preparePr } from './prcheckout.js'
import { linkPr } from './prwatch.js'
import { git } from './git.js'
import { folderCaps, peekProbe } from './caps.js'
import { validateCc } from './ccopts.js'
import { isClaudeModel } from './intent.js'
import { EFFORTS } from './modelswitch.js'

export { ownerEnv }

export type EngineView = CodeEngineView

const CLAUDE_MODELS = [{ id: 'default', label: 'Default', isDefault: true }, { id: 'opus', label: 'Opus' }, { id: 'fable', label: 'Fable' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku' }]
/** Each engine probe (a CLI status, the model list) is cut off after this: a hung CLI cannot stall a refresh. */
export const probeLimit = { ms: 8000 } // a field so a test can shorten it
const SIGN_IN = 'Sign in to Claude Code in Settings → Models.'
export { setClaudeCliState } from './clistate.js'
/** Claude Code is the built-in path: no registered engine. Ready with an Anthropic key, or with its own login (`cliState`, filled by the claude-plan plugin that reads `claude auth status`). */
async function claudeStatus(ctx: Ctx, discover = false): Promise<EngineStatus> {
  if (ownerEnv.fake) return { ready: true, models: CLAUDE_MODELS }
  const ok = await Promise.race([(claudeCli.state?.(ctx) ?? Promise.resolve(false)).catch(() => false), new Promise<false>((r) => setTimeout(() => r(false), probeLimit.ms).unref())]) // a hung `claude auth status` is not signed in, never a stalled list
  return ok ? { ready: true, models: discover ? await discoveredModels(ctx) : known() } : { ready: false, hint: SIGN_IN, models: [] }
}
const asModels = (ms: { id: string; label: string; resolved?: string }[]): EngineStatus['models'] => {
  const rest = ms.filter((m) => m.id !== 'default'), res = (m?: { resolved?: string }) => (m?.resolved ? { resolved: m.resolved } : {})
  return rest.length ? [{ ...CLAUDE_MODELS[0]!, ...res(ms.find((m) => m.id === 'default')) }, ...rest.map((m) => ({ id: m.id, label: m.label, ...res(m) }))] : CLAUDE_MODELS
}
/** What the start box was shown: the cached probe's models, else the short list. A start never spawns a probe. */
export const isShortList = (ms: unknown): boolean => ms === CLAUDE_MODELS
const known = (): EngineStatus['models'] => { const c = peekProbe(); return c?.models?.length ? [...new Map([...asModels(c.models), ...CLAUDE_MODELS].map((m) => [m.id, m])).values()] : CLAUDE_MODELS }
/** The models Claude Code itself offers (supportedModels via the idle probe, caps.ts), Default first. The short list is only what is left when the CLI cannot be asked. */
async function discoveredModels(ctx: Ctx): Promise<EngineStatus['models']> {
  try {
    const caps = await Promise.race([folderCaps(ctx), new Promise<never>((_, no) => setTimeout(() => no(new Error('slow')), probeLimit.ms).unref())])
    return asModels(caps.models ?? [])
  } catch { return CLAUDE_MODELS }
}

/** An engine whose own check hangs is not ready (never guessed ready). */
export const TOO_SLOW = 'The check took too long. Try again.'
const within = <T extends EngineStatus>(p: Promise<T>, ms: number): Promise<EngineStatus> => Promise.race([p, new Promise<EngineStatus>((r) => setTimeout(() => r({ ready: false, hint: TOO_SLOW, models: [] }), ms).unref())])

/** The short model list for an engine on another computer: its own CLI picks the model (`default`); the real list is that computer's to give. */
const REMOTE_MODELS: Partial<Record<CodeEngineId, EngineStatus['models']>> = { codex: [{ id: 'default', label: 'Default', isDefault: true }], 'cursor-cli': [{ id: 'auto', label: 'Auto', isDefault: true }], grok: [{ id: 'default', label: 'Default', isDefault: true }] }

/**
 * `remote`: the session runs on another computer, whose own Claude login is not checked from here (a failed sign-in shows up in the session's output).
 * Claude Code runs there as is. An engine that `runsRemote` (Codex, Cursor) is ready when its plugin is on and its CLI is on that computer (`machineId`, probed through its daemon); its sign-in is that computer's and is not checked from here.
 * Any other engine only runs on the server.
 */
export async function engineView(ctx: Ctx, id: CodeEngineId, remote = false, discover = false, machineId?: string): Promise<EngineView> {
  {
    const e = registeredEngine(id)
    const base = { id, label: CODE_ENGINE_LABELS[id], ...(id === 'claude-code' ? { efforts: [...EFFORTS] } : {}), ...(id === 'claude-code' || e?.fast ? { fast: true } : {}), decides: id === 'claude-code' ? false : e ? !e.enforcesAsk : true, defaultWorkspace: remote && id !== 'claude-code' ? 'current' as const : defaultWorkspace(ctx, id) } // a session on another computer works in the folder itself
    try {
      if (remote && id === 'claude-code') return { ...base, ready: true, models: CLAUDE_MODELS }
      if (remote) {
        const bin = remoteBinOf(e)
        if (!e || !bin) return { ...base, ready: false, hint: `${CODE_ENGINE_LABELS[id]} can only run on the server for now.`, models: [] }
        e.admit(ctx, { remote: true }) // plugin off: its own sentence
        if (!machineId) return { ...base, ready: false, hint: `Pick the computer ${CODE_ENGINE_LABELS[id]} should run on first.`, models: [] }
        const found = await Promise.race([remoteBinPath(ctx, machineId, bin), new Promise<'slow'>((r) => setTimeout(() => r('slow'), probeLimit.ms).unref())])
        if (found === 'slow') return { ...base, ready: false, hint: TOO_SLOW, models: [] }
        if (!found) return { ...base, ready: false, hint: missingOn(e, ctx, machineId), models: [] }
        return { ...base, ready: true, hint: `Uses ${machineLabel(ctx, machineId)}'s own ${CODE_ENGINE_LABELS[id]} sign-in.`, models: REMOTE_MODELS[id] ?? [] }
      }
      if (id !== 'claude-code') {
        if (!e) return { ...base, ready: false, hint: `${CODE_ENGINE_LABELS[id]} is not available.`, models: [] }
        e.admit(ctx) // plugin off, CLI missing or no agent set up: its own sentence
      }
      const s = await (id === 'claude-code' ? claudeStatus(ctx, discover) : within(e!.status?.(ctx) ?? Promise.resolve<EngineStatus>({ ready: true, models: [] }), probeLimit.ms))
      return { ...base, ready: s.ready, ...(s.hint ? { hint: redactSecrets(s.hint) } : {}), models: s.ready ? s.models : [] }
    } catch (e) {
      return { ...base, ready: false, hint: redactSecrets(e instanceof Error ? e.message : 'Not available'), models: [] }
    }
  }
}
export const engineViews = (ctx: Ctx, discover = false): Promise<EngineView[]> => Promise.all(CODE_ENGINES.map((id) => engineView(ctx, id, false, discover)))

const Start = z.object({
  repoId: z.string().min(1).max(64).optional(), path: z.string().min(1).max(1000).optional(), machineId: z.string().min(1).max(100).optional(), scratch: z.boolean().optional(), engine: z.enum(CODE_ENGINES), model: z.string().max(120).optional(),
  mode: z.enum(CODE_MODES).optional(), effort: z.enum(EFFORTS).optional(),
  /** Claude Code's own options for this session (codeClaude.ts CodeCcOptions; ccopts.ts checks them). */ cc: z.unknown().optional(),
  /** Check this pull request out (address, #42, or gh pr checkout 42): its branch, in a new worktree or the current folder (prcheckout.ts). */ pr: z.string().trim().min(1).max(300).optional(),
  workspace: z.enum(['new', 'current']).optional(), worktreePath: z.string().min(1).max(1000).optional(), confirm: z.boolean().optional(), prompt: z.string().trim().max(120_000).default(''), botId: z.string().min(1).max(100).optional(),
  /** Multi-repository worktree: the folders of the project's repositories that get a worktree each (taskfolder.ts checks them against the project's own list). */ repos: z.array(z.string().min(1).max(1000)).max(128).optional(),
  base: z.string().regex(REF_OK).optional(), setupId: z.string().regex(SETUP_ID).optional(),
  /** Files uploaded from the start page under `stage` (routes.attach.ts start-attachments). */ stage: z.string().regex(STAGE).optional(), attachments: z.array(z.string().max(64)).max(CODE_ATTACH_LIMITS.perMessage).optional(),
})

/** A helper that a session on a linked server started here (delegatemachine.ts): what its parent may not do, it may not either. */
const Helper = z.object({
  parent: z.string().min(1).max(100), title: z.string().max(200), source: z.enum(['user', 'routine', 'task', 'heartbeat', 'agent']),
  tainted: z.boolean().optional(), taintSources: z.array(z.string().max(100)).max(20).optional(), noSkip: z.boolean().optional(), /** A Bot started it, not a session: it may have helpers of its own. */ bot: z.boolean().optional(),
})
/** Started like a local helper (delegate.ts): never the owner's own words, the picked mode holds over this server's Bot, and it has no helpers of its own. */
const helperOf = (h: z.infer<typeof Helper>, botId: string) => ({
  source: h.source, origin: 'agent' as const, ownerMode: true as const, ...(h.bot ? {} : { delegatedBy: h.parent }), parent: { agentId: botId, name: `${h.bot ? `Bot ${h.title}` : `session "${h.title}"`} on a linked computer` },
  ...(h.tainted ? { tainted: true, taintSources: h.taintSources?.length ? h.taintSources : ['linked-parent'] } : {}), ...(h.noSkip ? { noSkip: true as const } : {}),
})
const HelperStart = Start.extend({ mode: z.enum(CODE_MODES), title: z.string().max(200).optional(), helper: Helper })

/**
 * The owner's own start (New tab, Coding session). The owner pressing Enter is the approval, so there is no start card; everything at run time is the same as a
 * Bot start: per-call cards by mode, attended-only engines, one worker per worktree, worktree provenance, secret-dir policy. Owner only: a paired phone is refused.
 * The record is hosted by the main Bot (approval cards land in its chat, usage counts there) but is `origin: 'user'` with parent `owner`; no Bot is a participant unless the owner picked "With" (`bots: []` at create, then addBot).
 */
export function ownerStartRoutes(app: Hono, ctx: Ctx): void {
  // A route of its own, not a field of the start below: a linked server from before it answers 404, so no helper ever starts there without its parent's limits.
  app.post('/api/claude-code/start-helper', async (c) => {
    const no = denyNonOwner(c) ?? denyCli(c); if (no) return no
    const p = HelperStart.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    if (p.data.machineId && !isServerMachine(ctx, p.data.machineId)) throw new HttpError(400, 'A helper started from a linked server runs on this computer.')
    await assertAttended(ctx, p.data.helper.source, { engine: p.data.engine } as Rec)
    return begin(c, p.data, p.data.helper)
  })
  app.post('/api/claude-code/sessions', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Start.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return begin(c, p.data)
  })
  type Ask = z.infer<typeof Start> & { title?: string }
  /** "Auto" in the start box: the owner's ranked list decides, even with it off for Bots. What exists only in one folder (a worktree, a pull request, several repositories) stays with its project. */
  async function begin(c: Context, b: Ask, helper?: z.infer<typeof Helper>): Promise<Response> {
    if (b.machineId !== AUTO_MACHINE) return beginAt(c, b, helper)
    const repo = b.repoId && !b.scratch ? repoOf(ctx, b.repoId) : undefined
    const at = repo && !b.worktreePath && !b.pr && !b.repos?.length ? await place(ctx, repo, { worktree: b.workspace !== 'current', peers: !b.stage && !b.botId, force: true, engine: b.engine }) : undefined
    try { return await beginAt(c, { ...b, repoId: at?.repo.id ?? b.repoId, machineId: at ? at.repo.machineId ?? at.machine.id : repo ? repoMachine(repo) : undefined }) } finally { at?.release() }
  }
  async function beginAt(c: Context, b: Ask, helper?: z.infer<typeof Helper>): Promise<Response> {
    const cli = isCli(c.get('principal' as never) as Parameters<typeof isCli>[0])
    if (!cli && !helper) ownerSeen(ctx)
    if (cli && (b.mode === 'skip' || b.mode === 'act' || b.mode === 'edits')) return c.json({ error: 'The tabs command can only start a session in Supervised or Auto. Pick the mode in the app.' }, 403)
    // The chosen computer runs its own Tabs server: that server creates and owns the session (it keeps running when this computer closes), with its own Claude login.
    // A computer with a daemon here and a Tabs server of its own is linked on the spot (its daemon offers a code): the session is then created and owned there.
    const peer = peerForMachine(ctx, b.machineId) ?? (b.machineId && !isServerMachine(ctx, b.machineId) && !b.machineId.startsWith('peer:') ? (confirmLink(ctx, b.machineId), await linkMachine(ctx, b.machineId, 'owner').catch(() => undefined)) : undefined)
    if (peer) { const r = await startOnPeer(ctx, peer, b as Record<string, unknown>, (c.get('principal' as never) as { via?: string } | undefined)?.via ?? 'owner'); return c.json(r.body as object, r.status as 200) }
    // A folder the owner picked or typed is approved by that choice (git or not; the secret-folder rule still applies inside addRepo). An id names one already approved.
    const repo = b.scratch ? undefined : b.path && !b.repoId ? (await addRepo(ctx, b.path, undefined, resolveMachine(ctx, b.machineId).server ? undefined : resolveMachine(ctx, b.machineId).id, cli)).repo : b.repoId ? repoOf(ctx, b.repoId) : undefined
    if (!repo && !b.scratch) throw new HttpError(400, b.repoId ? 'That folder is not an approved repo. Add it first.' : 'Pick a folder to work in.')
    const mach = resolveMachine(ctx, b.machineId ?? (repo ? repoMachine(repo) : undefined))
    const eng = await engineView(ctx, b.engine, !mach.server, false, mach.id) // only the chosen engine is probed (on another computer: through its daemon)
    if (!eng.ready) { engineChanged(); throw new HttpError(409, `${eng.label} is not ready any more, so nothing was started. ${eng.hint ?? 'Set it up in Settings → Models.'}`.trim()) } // the New tab's list showed it ready: refresh that list too
    // The start box listed Claude Code's own models, but that list is cached 10 minutes and a remote computer only has the short list: any alias or claude-* id is still one Claude Code takes.
    if (b.model && !eng.models.some((m) => m.id === b.model) && !(b.engine === 'claude-code' && isClaudeModel(b.model))) throw new HttpError(400, `${eng.label} has no model "${b.model.slice(0, 60)}".`)
    const model = b.model && b.model !== 'default' ? b.model : b.engine === 'acp' ? eng.models[0]?.id : undefined // an Other agent's "model" is the agent itself
    const host = ctx.agents.ensureMain()
    if (b.botId && !ctx.agents.get(b.botId)) throw new HttpError(400, 'That Bot does not exist.')
    if (b.botId === host.id) throw new HttpError(400, `${host.name} already hosts this session's approvals; pick another Bot, or none.`)
    const startMode = startModeFor(b.mode ?? (cli ? 'ask' : config(ctx).defaultMode), repo, eng.decides) // the agent decides for Cursor and Other agents: a mode would promise what Tabs cannot enforce; with no pick: the owner's default, else Act on its own for a trusted repo (the tabs command: Ask)
    const staged = b.stage && b.attachments?.length ? await resolve(ctx, b.stage, b.attachments) : []
    if (!mach.server && staged.some((i) => i.meta.kind === 'file')) throw new HttpError(400, 'Only pictures, PDFs and text files can go to a session on another computer.')
    if (!b.prompt && staged.length) throw new HttpError(400, 'Add a message to send the files with')
    const extra = staged.length ? assemble(b.engine, staged, []) : undefined // refuses a kind the engine cannot take, before anything is created
    const cc = b.engine === 'claude-code' ? validateCc(b.cc, 'owner', ctx.cfg.dataRoot) : undefined
    if (cc?.continueLatest && b.workspace !== 'current' && !b.scratch && repo?.vcs !== 'none') throw new HttpError(400, 'Continuing the latest conversation runs in the folder it was in: pick the current folder')
    if (b.pr && (b.scratch || !repo || repo.vcs === 'none' || !mach.server)) throw new HttpError(400, 'A pull request is checked out in a git folder on this computer.')
    if (b.pr && b.worktreePath) throw new HttpError(400, 'Pick a new worktree or the current folder for a pull request, not an existing worktree.')
    const pr = b.pr && repo ? await preparePr(repo.path, b.pr) : undefined
    if (pr && repo && b.workspace === 'current') await git(repo.path, ['switch', '-c', pr.branch, pr.startRef]).catch((e) => { throw new HttpError(409, `Could not switch this folder to the pull request: ${String(e instanceof Error ? e.message : e).split('\n')[0]!.slice(0, 200)}`) })
    const r = await create(ctx, { agentId: host.id, machineId: mach.id, engine: b.engine, ...(helper ? helperOf(helper, host.id) : { source: 'user' as const, origin: 'user' as const }), ...(b.title ? { title: b.title } : {}), bots: [], repoId: repo?.id ?? SCRATCH_REPO, ...(pr ? { worktree: b.workspace === 'current' ? 'none' : 'new', ...(b.workspace === 'current' ? {} : { branch: pr.branch, startRef: pr.startRef }), title: `PR #${pr.number}: ${pr.title}`.slice(0, 200) } : b.scratch ? { scratch: true } : b.worktreePath ? { worktree: b.worktreePath } : b.workspace ? { worktree: b.workspace === 'current' ? 'none' : 'new' } : {}), prompt: b.prompt, ...(model ? { model } : {}), ...(b.effort && b.engine === 'claude-code' ? { effort: b.effort } : {}), ...(startMode ? { startMode } : {}), ...(b.confirm ? { confirm: true } : {}), ...(extra ? { extra } : {}), ...(cc ? { cc } : {}), ...(b.base ? { base: b.base } : {}), ...(b.repos?.length && b.workspace === 'new' && !pr && !b.worktreePath ? { repos: b.repos } : {}), setup: beginSetup(ctx, b.setupId) })
    if ('needsConfirmation' in r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Close other apps or sessions, or start anyway.`)
    const rec = liveRec(ctx, r.id) ?? sessions(ctx).get(r.id) ?? r
    if (pr) try { linkPr(ctx, rec.id, pr.url) } catch { /* the session still starts; the link is a convenience */ }
    if (staged.length) adopt(ctx, b.stage!, rec.id, staged) // the first message already names these ids: the files follow the session
    { const via = (c.get('principal' as never) as { via?: string } | undefined)?.via; if (via) ctx.audit.log('code_session_started_by_device', rec.id, { deviceId: via }) } // another server driving this one: named in the audit trail, never the prompt
    if (b.botId) addBot(ctx, rec, b.botId, 'owner') // "With: <Bot>": the owner adding a Bot needs no card; the Bot gets the hand-over brief
    return c.json({ id: rec.id, agentId: rec.agentId, title: rec.title } satisfies CodeStartRes)
  }
  // The Permissions menu in the session tab: the session's own mode from here on, whether or not it was started with one.
  app.patch('/api/claude-code/sessions/:id/mode', async (c) => {
    const no = denyNonOwner(c) ?? denyPhone(ctx, c); if (no) return no
    const p = z.object({ mode: z.enum(CODE_MODES) }).safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, `mode must be one of ${CODE_MODES.join(', ')}`)
    if (p.data.mode === 'skip' || p.data.mode === 'act' || p.data.mode === 'edits') { const cn = denyCli(c, 'The tabs command can only move a session to Supervised or Auto. Do it in the app.'); if (cn) return cn }
    const s = sessions(ctx).get(c.req.param('id'))
    if (!s) throw new HttpError(404, 'No such session')
    if (engineFor(s)?.enforcesAsk === false) throw new HttpError(409, decidesSentence(engineLabel(s)))
    if (p.data.mode === 'skip' && unskippable(ctx, s)) throw new HttpError(409, CODE_WORKFLOW_WHY)
    // Claude Code's own mode (Auto-accept edits, Don't ask, bypass) would override the pick: back to its normal one first.
    if (!s.engine && (s.bypassPermissions || ['acceptEdits', 'dontAsk', CODE_BYPASS_MODE].includes((liveRec(ctx, s.id) ?? s).ccMode ?? s.cc?.mode ?? 'default'))) {
      await control(ctx, s.id, { op: 'mode', value: 'default' }, 'owner')
      const after = liveRec(ctx, s.id) ?? sessions(ctx).get(s.id)!
      after.ccMode = 'default'
      save(ctx, after, true)
    }
    const rec = liveRec(ctx, s.id) ?? sessions(ctx).get(s.id)!
    rec.startMode = p.data.mode
    if (p.data.mode === 'skip') delete rec.ownerMode; else rec.ownerMode = true // a stricter pick holds even while its Bot has Skip permissions on
    save(ctx, rec, true)
    if (p.data.mode === 'skip') approveSkipped(ctx, rec.agentId, rec.id) // cards already waiting that Skip now waives (never a floor)
    return c.json({ startMode: rec.startMode })
  })
}
