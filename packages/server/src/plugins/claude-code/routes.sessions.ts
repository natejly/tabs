import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeBotsRes, CodeRenameRes, CodeEvent, CodeOwnerSendRes, CodeSession, CodeSummary, Principal } from '@tabs/protocol'
import { CODE_ATTACH_LIMITS, PROJECT_COLORS } from '@tabs/protocol'
import type { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { ownerSeen } from '../../ownerseen.js'
import { denyCli, denyNonOwner, isCli, trackSession, bearerOf } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { enqueueSSE } from '../../events.js'
import { subscribeEvents } from './eventstream.js'
import { HttpError, errMsg } from '../../util.js'
import { dropAll } from './attach.js'
import { prune } from './checkpoint.js'
import { ownWorktree } from './ship.js'
import { scratchRootProblem } from './scratch.js'
import { candidates } from './candidates.js'
import { cleanupTick } from './wtcleanup.js'
import { checkPrefix, diffFiles, git, REF_OK, refsOf, removeWorktree, SPARSE_PATH, worktrees } from './git.js'
import { mem } from './memory.js'
import { claudeConfigDirs } from './profiles.js'
import { dropFromIndex } from './search.js'
import { isServerMachine, machineView, resolveMachine } from './machines.js'
import { gitOf, onOtherComputer } from './remotefiles.js'
import { addPeerRepo, addRepo, dirOn, isRepo, isRepoOn, secretReason } from './repos.js'
import { discard, refresh, sharedWorktree } from './finish.js'
import { sideChatsOf } from './sidelife.js'
import { buildReport } from './report.js'
import { addBot, removeBot, sendTo } from './control.js'
import { sessionPages } from './browsermcp.js'
import { declineWithReply } from './declinereply.js'
import { ownerSendWith } from './routes.attach.js'
import { sendOnce } from './sendonce.js'
import { EFFORTS, switchModel } from './modelswitch.js'
import { ownerOrPhone as ownerOrPhoneFor, ownerOrReviewPhone } from './ownerphone.js'
import { dropJobFiles, interrupt, liveRec, queuedCount, resume, resumeNow, sendHeldNow, settled, steer, stop, withdrawQueued } from './runner.js'
import { save } from './save.js'
import { endSession } from './endsession.js'
import { folderProblem } from './sidechat.js'
import { PEER_PREFIX, peerSessions } from './peers.js'
import { ProjectDefaultsSchema } from './projectdefaults.js'
import { Action, commandHash, isAutomatic, readProjectFile } from './projectfile.js'
import { codeBus, config, events, listRow, noteDeleted, pub, repoOf, SCALAR, saveConfig, sessions } from './store.js'
import { hiddenSessionIds } from './tagfilter.js'
import { endBypassAll } from './sessionctl.js'
import { sdkSessions } from './sdksessions.js'
import { sdkCwd } from './runner.js'
import { answerAside } from './asides.js'
import { removeTaskRepos } from './taskfolder.js'
import { dropImages } from './toolimages.js'
import { dropMedia } from './sendmedia.js'
import { codeEventText, termRead, termReady, termSeed } from './term.js'
import { diffTarget } from './diffrepo.js'
import { keepStarting } from './unsent.js'
import { deviceIdOf } from '../devices/index.js'

/** An existing folder: absolute, symlinks resolved, never `/`, the home folder itself, or anything inside a `.git` folder. */
export function safeDir(p: string): string | undefined {
  if (!path.isAbsolute(p) || p.includes('\0')) return 'Use an absolute folder'
  let r: string
  try { r = fs.realpathSync(p); if (!fs.statSync(r).isDirectory()) return 'That is not a folder' } catch { return 'That folder does not exist' }
  const home = (() => { try { return fs.realpathSync(os.homedir()) } catch { return os.homedir() } })()
  if (r === path.parse(r).root || r === home) return 'Pick a folder inside your home folder, not the top of it'
  if (r.split(path.sep).includes('.git')) return 'Not inside a .git folder'
  return undefined
}
const absDir = z.string().max(1000) // safeDir is checked in the route, only for values this save changes (a folder that has since gone must not block other saves)
const Rules = z.object({ enabled: z.boolean(), inactiveDays: z.number().int().min(1).max(3650).optional(), settledDays: z.number().int().min(1).max(3650).optional(), onMerged: z.boolean().optional(), noCommits: z.boolean().optional(), keep: z.enum(['uncommitted', 'files', 'tracked']).optional() })
const Repo = z.object({
  id: z.string().min(1).max(64), label: z.string().min(1).max(80), path: z.string(), // isRepo is checked in the route, only for paths that changed
  base: z.string().max(200), vcs: z.enum(['git', 'none']).optional(), machineId: z.string().max(100).optional(), mergeInto: z.string().optional(), qa: z.string().max(1000).optional(), permissionMode: z.enum(['ask', 'edits']).optional(), worktreeDir: absDir.optional(), forge: z.enum(['github', 'gitlab', 'bitbucket', 'azure', 'forgejo']).optional(), gitHooks: z.boolean().optional(), projectScripts: z.boolean().optional(), projectScriptHashes: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(50).optional(), actions: z.array(Action).max(30).optional(), layoutApproved: z.object({ create: z.string().regex(/^[0-9a-f]{64}$/).optional(), remove: z.string().regex(/^[0-9a-f]{64}$/).optional() }).optional(), trusted: z.boolean().optional(), ghUser: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/).optional(), color: z.enum(PROJECT_COLORS).optional(), icon: z.string().max(16).optional(), iconImage: z.string().max(300).optional(), pinned: z.boolean().optional(), archived: z.boolean().optional(), grouping: z.enum(['repository', 'path', 'separate']).optional(), defaults: ProjectDefaultsSchema.optional(),
  cleanup: z.union([z.literal('off'), Rules]).optional(), sparsePaths: z.array(z.string().regex(SPARSE_PATH)).max(50).optional(),
  folders: z.array(z.string().max(1000)).max(128).optional(), // tracked folders (multirepo.ts): kept through a whole-config save; added and removed only by their own routes
})
const Config = z.object({
  repos: z.array(Repo).max(50).refine((r) => new Set(r.map((x) => x.id)).size === r.length, 'Duplicate repo id'),
  ...SCALAR,
  ghOwners: z.record(z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38})$/), z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/)).optional(), forgesOff: z.array(z.enum(['github', 'gitlab', 'bitbucket', 'azure', 'forgejo', 'gitcafe', 'tanstack', 'origin'])).max(8).optional(),
  interactive: z.boolean().optional(),
  denyRules: z.array(z.string().trim().min(1).max(200).regex(/^[^\n\r\0]+$/)).max(50).optional(), // added to Tabs's fixed deny list on every session
  scratchRoot: absDir.optional(), // owner-only with the rest of this route; refused below when it is inside the data root or a secret folder
  allowBypass: z.boolean().optional(), // owner-only with the rest of this route (bypass.ts): never mirrored to settings.plugins, so no other path sets it
  codexGlobalSetup: z.boolean().optional(), // owner-only with the rest of this route: loads the owner's own Codex plugins, apps and MCP servers into Codex sessions
  branchPrefix: z.string().max(40).optional().superRefine(async (p, x) => { const m = await checkPrefix(p ?? ''); if (m) x.addIssue({ code: 'custom', message: m }) }),
  worktreeLocation: z.enum(['repo', 'folder', 'perRepo']).optional(), worktreeFolder: absDir.optional(), autoCleanup: z.boolean().optional(), cloneHostFolders: z.boolean().optional(), autoPull: z.boolean().optional(), workspace: z.enum(['new', 'current']).optional(), fetchMinutes: z.union([z.literal(0), z.literal(1), z.literal(5), z.literal(15), z.literal(30), z.literal(60)]).optional(), fetchSeconds: z.union([z.literal(0), z.literal(10), z.literal(30), z.literal(60), z.literal(300), z.literal(900), z.literal(1800), z.literal(3600)]).optional(),
  deleteWorktreeWithThread: z.enum(['ask', 'always', 'never']).optional(), cleanup: Rules.optional(), captureRetentionDays: z.number().int().min(0).max(3650).optional(), logRetentionDays: z.number().int().min(0).max(3650).optional(),
  commitStyle: z.enum(['repo', 'conventional']).optional(), commitNotes: z.string().max(500).optional(),
  writerModel: z.string().max(100).regex(/^[\w-]+:\S+$/).optional(), reviewModel: z.string().max(100).regex(/^[\w-]+:\S+$/).optional(), reviewNotes: z.string().max(500).optional(), branchNaming: z.enum(['static', 'semantic', 'custom']).optional(), branchNotes: z.string().max(500).optional(), followPrTemplate: z.boolean().optional(), removeAgentCredits: z.boolean().optional(), worktreeSubmodules: z.enum(['recursive', 'top', 'skip']).optional(), fastWorktree: z.boolean().optional(),
  permissions: z.object({ mode: z.enum(['ask', 'auto', 'allowed']), allowedTools: z.array(z.string().trim().min(1).max(200)).max(50), skipPermissions: z.boolean(), /* E16: accepted for old clients, ignored */ agentDecides: z.boolean().optional() }).optional(),
})

/** The repo's shared .git dir as an absolute realpath: equal for a checkout and its worktrees. */
const commonDir = async (cwd: string): Promise<string> => fs.realpathSync(path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim()))

const Steer = z.object({
  text: z.string().max(4000).optional(), priority: z.enum(['now', 'next']).optional(), expectedTurnId: z.string().max(64).optional(),
  cols: z.number().int().min(2).max(500).optional(), rows: z.number().int().min(2).max(200).optional(),
}).refine((b) => !!b.text?.trim() || (b.cols !== undefined && b.rows !== undefined), { message: 'Nothing to send' })
const ModelBody = z.object({ model: z.string().trim().min(1).max(100).optional(), effort: z.enum(EFFORTS).optional(), fast: z.boolean().optional(), ultrathink: z.boolean().optional(), option: z.object({ id: z.string().min(1).max(120), value: z.string().min(1).max(120) }).optional() })
const BotBody = z.object({ botId: z.string().min(1).max(100) })
const RehomeBody = BotBody.extend({ from: z.string().min(1).max(100) })
const Send = z.object({ /** The tab's id for this message: a Retry of the same one is answered, not sent twice (sendonce.ts). */ clientId: z.string().regex(/^[\w-]{8,64}$/).optional(), text: z.string().max(120_000), steer: z.boolean().optional(), hold: z.boolean().optional(), attachments: z.array(z.string().max(64)).max(CODE_ATTACH_LIMITS.perMessage).optional(), files: z.array(z.string().max(500)).max(8).optional(), sessions: z.array(z.string().max(80)).max(3).optional(), models: z.array(z.string().max(80)).max(4).optional(), prs: z.array(z.number().int().positive()).max(6).optional() }).refine((b) => !!b.text.trim() || !!b.attachments?.length || !!b.files?.length || !!b.sessions?.length, { message: 'Nothing to send' })
const Resume = z.object({ prompt: z.string().max(120_000).optional(), confirm: z.boolean().optional() })
async function body<T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>, optional = false): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => (optional ? {} : null)))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}

export function sessionRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/summary', (c) => {
    const all = sessions(ctx).list()
    const out: CodeSummary = {
      // "N running" counts turns in flight: a live session idle between turns is not running, and one waiting on the owner is counted as waiting
      active: all.filter((s) => s.live && s.state === 'running').length, queued: all.filter((s) => s.state === 'queued').length, waiting: all.filter((s) => s.state === 'waiting').length,
      memoryPct: Math.round(mem.level()),
    }
    return c.json(out)
  })
  app.get('/api/claude-code/config', (c) => c.json(config(ctx)))
  app.put('/api/claude-code/config', async (c) => {
    const no = denyNonOwner(c) ?? denyCli(c); if (no) return no // repos, permissions and the bypass switch are the owner's trust settings
    const p = await Config.safeParseAsync(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const prev = new Map(config(ctx).repos.map((r) => [r.id, r]))
    for (const r of p.data.repos) {
      const was = prev.get(r.id)
      // sec-7-07: the pins are the server's own: a saved config never sets them, and turning project scripts on pins what the file says now (the owner just read and chose it).
      if (r.projectScripts && !was?.projectScripts) r.projectScriptHashes = readProjectFile(r.path).filter(isAutomatic).map((a) => commandHash(a.command))
      else if (was?.projectScriptHashes) r.projectScriptHashes = was.projectScriptHashes
      else delete r.projectScriptHashes
      // A stale path someone else left must not block saving other settings: only paths this save changes are checked.
      if (was?.path !== r.path) { // any existing folder, git or not; the server decides which, whatever the client sent
        if (!(await dirOn(ctx, r.machineId, r.path))) throw new HttpError(400, `repos.${r.id}.path: Folder not found`)
        const bad = await secretReason(ctx, r.machineId, r.path)
        if (bad) throw new HttpError(400, `repos.${r.id}.path: ${bad}`)
        if (await isRepoOn(ctx, r.machineId, r.path)) delete r.vcs; else r.vcs = 'none'
      }
      if (r.vcs !== 'none' && !r.base) r.base = 'origin/main' // only a plain folder may have no base branch
      if (r.worktreeDir && was?.worktreeDir !== r.worktreeDir) { const m = safeDir(r.worktreeDir); if (m) throw new HttpError(400, `repos.${r.id}.worktreeDir: ${m}`) }
      if (r.mergeInto && was?.mergeInto !== r.mergeInto) {
        if (!isRepo(r.mergeInto)) throw new HttpError(400, `repos.${r.id}.mergeInto: Merge target is not a git work tree`)
        if ((await commonDir(r.path).catch(() => 'a')) !== (await commonDir(r.mergeInto).catch(() => 'b'))) throw new HttpError(400, `repos.${r.id}.mergeInto: the merge target must be a checkout of the same repo`)
      }
    }
    if (p.data.scratchRoot && p.data.scratchRoot !== config(ctx).scratchRoot) { const m = scratchRootProblem(ctx.cfg.dataRoot, p.data.scratchRoot); if (m) throw new HttpError(400, `scratchRoot: ${m}`) }
    if (p.data.worktreeFolder && p.data.worktreeFolder !== config(ctx).worktreeFolder) { const m = safeDir(p.data.worktreeFolder); if (m) throw new HttpError(400, `worktreeFolder: ${m}`) }
    const wasBypass = config(ctx).allowBypass === true
    const { defaultMode } = config(ctx) // only routes.permdefault.ts changes it: the schema drops it from this body
    saveConfig(ctx, { ...p.data, ...(defaultMode ? { defaultMode } : {}), permissions: { ...config(ctx).permissions, ...p.data.permissions } })
    void cleanupTick(ctx, true).catch(() => {}) // a rule change takes effect now, not at the next hour
    if ((p.data.allowBypass === true) !== wasBypass) ctx.audit.log('code_bypass_setting', undefined, { allowBypass: p.data.allowBypass === true, by: 'owner' })
    if (wasBypass && p.data.allowBypass !== true) await endBypassAll(ctx)
    return c.json(config(ctx))
  })

  app.get('/api/claude-code/repos/candidates', async (c) => c.json(isServerMachine(ctx, c.req.query('machineId')) ? await candidates(config(ctx).repos.filter((r) => isServerMachine(ctx, r.machineId)).map((r) => r.path), 8, claudeConfigDirs(ctx)) : [])) // another computer's folders are browsed, not guessed
  app.post('/api/claude-code/repos', async (c) => {
    const no = denyNonOwner(c) ?? denyCli(c); if (no) return no // approving a folder is what lets a session run in it
    const b = await body(c, z.object({ path: z.string().min(1).max(1000), label: z.string().min(1).max(80).optional(), machineId: z.string().max(100).optional() }))
    if (b.machineId?.startsWith(PEER_PREFIX)) { const r = await addPeerRepo(ctx, b.machineId, b.path); return c.json({ ...r.cfg, repoId: r.repo.id }) } // a linked server's computer with no daemon here
    const m = resolveMachine(ctx, b.machineId)
    const { cfg, repo } = await addRepo(ctx, b.path, b.label, m.server ? undefined : m.id)
    return c.json({ ...cfg, repoId: repo.id })
  })

  app.get('/api/claude-code/repos/:id/refs', async (c) => { // the New tab's base-branch picker
    const r = repoOf(ctx, c.req.param('id'))
    if (!r || r.vcs === 'none') return c.json({ refs: [] })
    return c.json({ refs: await refsOf(r.path).catch(() => []) })
  })
  app.get('/api/claude-code/repos/:id/worktrees', async (c) => {
    const r = repoOf(ctx, c.req.param('id'))
    if (!r) throw new HttpError(404, 'No such repo')
    return c.json(await worktrees(r.path).catch((e) => { throw new HttpError(400, errMsg(e)) }))
  })

  // The branches a task can start from (the Base select in Settings): the repo's origin branches, `origin/<name>`.
  app.get('/api/claude-code/repos/:id/branches', async (c) => {
    const r = repoOf(ctx, c.req.param('id'))
    if (!r) throw new HttpError(404, 'No such repo')
    const out = await git(r.path, ['branch', '--list', '-r', 'origin/*']).catch(() => '')
    return c.json({ branches: out.split('\n').map((l) => l.trim()).filter((l) => l && !l.includes(' -> ')) })
  })

  const get = (id: string) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    return s
  }
  // `?all=1` is accepted for the panel; there is no per-Bot filter to lift, so the list is always everything.
  app.get('/api/claude-code/sessions', async (c) => {
    // Archived sessions are out of the list (`?archived=1` is the Archive page's list, archived only); `?settled=0` leaves Settled to its own paged route, a linked server's too.
    const archived = c.req.query('archived') === '1'
    const noSettled = c.req.query('settled') === '0'
    const hidden = hiddenSessionIds(ctx)
    // A paired owner device that does not ask for light rows may be a linked server of an older version, which reads a helper's last message and a mentioned session's prompt off the row. The app and this version's servers ask.
    const who = (c as unknown as { get(k: string): unknown }).get('principal') as Principal | undefined
    const row = who?.kind === 'owner' && who.via && !isCli(who) && c.req.query('light') !== '1' ? (s: CodeSession) => s : listRow
    const mine = sessions(ctx).list().filter((s) => !hidden.has(s.id) && !!s.archivedAt === archived && !(noSettled && s.settledAt) && (!s.sideOf || c.req.query('side') === '1')).map((s) => row(pub(s, machineView(ctx))))
    // Linked servers' sessions ride along (owner only), each tagged `peer`; this server's own are untouched when none are linked or one is unreachable.
    const theirs = !archived && !ownerOrPhone(c) ? (await peerSessions(ctx, deviceIdOf(who)).catch(() => [])).filter((s) => !(noSettled && s.settledAt)) : [] // the home device or a paired phone (the phone is the owner away from the Mac)
    return c.json([...mine, ...theirs].sort((a, b) => b.createdAt - a.createdAt))
  })
  app.get('/api/claude-code/sessions/:id', async (c) => {
    const s = get(c.req.param('id'))
    const owner = ((c as unknown as { get(k: string): unknown }).get('principal') as { kind?: string } | undefined)?.kind === 'owner'
    const queued = owner ? queuedCount(ctx, s.id) : undefined // held by the server (queued behind the turn, or while it starts); not stored, not in the list
    const pages = c.req.query('pages') === '1' && owner && s.live ? await sessionPages(ctx, s.id) : [] // only the coding tab's own read asks (a browser lookup per fetch would slow every other caller); owner only: page titles and addresses are not for a paired device
    return c.json({ ...pub(s, machineView(ctx)), ...(pages.length ? { pages } : {}), ...(queued !== undefined ? { queued } : {}) })
  })
  app.patch('/api/claude-code/sessions/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ title: z.string().transform((t) => t.replace(/\s+/g, ' ').trim()).pipe(z.string().min(1).max(200)) }))
    const s = liveRec(ctx, c.req.param('id')) ?? get(c.req.param('id')) // the live record is the one the runner keeps writing
    s.title = b.title
    s.titleBy = 'owner'
    s.titleAt = Date.now()
    save(ctx, s, true) // the chat card follows (syncCard)
    if (s.sdkSessionId && !s.forkOnResume && !s.remote && !s.profile && (s.engine ?? 'claude-code') === 'claude-code') await sdkSessions.rename(s.sdkSessionId, b.title, { dir: sdkCwd(s) }).catch(() => {}) // Claude Code's own session name too (what /resume lists); never the owner's adopted original
    return c.json({ title: s.title } satisfies CodeRenameRes)
  })
  app.post('/api/claude-code/sessions/:id/steer', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const b = await body(c, Steer)
    get(c.req.param('id'))
    await steer(ctx, c.req.param('id'), b.text ?? '', b.priority, b.cols !== undefined && b.rows !== undefined ? { cols: b.cols, rows: b.rows } : undefined, b.expectedTurnId)
    return c.json({ ok: true })
  })
  // Co-input (docs/coding-orchestration.md section 3): the owner sends any time; the starting Bot sends through `code message` meanwhile.
  const ownerOrPhone = (c: { get(k: string): unknown; json(b: unknown, s: 403): Response }): Response | undefined => ownerOrPhoneFor(ctx, c)
  app.post('/api/claude-code/sessions/:id/send', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const b = await body(c, Send)
    if (b.sessions?.length) { const owner = denyNonOwner(c); if (owner) return owner } // another session's record is the owner's to attach, not a paired phone's
    const s = get(c.req.param('id'))
    const gone = folderProblem(ctx, s); if (gone) throw new HttpError(409, gone) // sending pauses until the owner picks a folder
    const cli = isCli(c.get('principal' as never) as Parameters<typeof isCli>[0]) // a Bot's shell is not the owner typing
    if (!cli) ownerSeen(ctx)
    const r = await sendOnce(s.id, b.clientId, () => (!cli && declineWithReply(ctx, s, b) ? Promise.resolve({ queued: false }) : ownerSendWith(ctx, s, b)))
    return c.json({ ok: true, queued: r.queued } satisfies CodeOwnerSendRes)
  })
  // Mid-session model/effort switch (modelswitch.ts): the owner's own session, so the home device or a paired phone. `applied`: now (the SDK took it) or next-turn.
  app.post('/api/claude-code/sessions/:id/model', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const b = await body(c, ModelBody)
    return c.json(await switchModel(ctx, get(c.req.param('id')), b))
  })
  // Participants: the owner (or a paired phone) hands the session to a Bot, or takes one out. No card: it is the owner's own session.
  app.post('/api/claude-code/sessions/:id/bots', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const b = await body(c, BotBody)
    return c.json({ bots: addBot(ctx, get(c.req.param('id')), b.botId, 'owner') } satisfies CodeBotsRes)
  })
  app.post('/api/claude-code/sessions/:id/rehome', async (c) => { // "Send to" another Bot: it becomes the home and the sender leaves
    const no = denyNonOwner(c) ?? denyCli(c); if (no) return no // the session takes the new home's permission mode, so this is a trust setting
    const b = await body(c, RehomeBody)
    return c.json({ bots: sendTo(ctx, get(c.req.param('id')), b.botId, b.from) } satisfies CodeBotsRes)
  })
  app.delete('/api/claude-code/sessions/:id/bots/:botId', (c) => {
    const no = ownerOrPhone(c); if (no) return no
    return c.json({ bots: removeBot(ctx, get(c.req.param('id')), c.req.param('botId')) } satisfies CodeBotsRes)
  })
  // The pending approval of a waiting session, as its card shows it (the gate's own entry: detail up to 4,096 chars with a truncation marker, secrets redacted). The wait record's copy is shorter and unmarked.
  app.get('/api/claude-code/sessions/:id/approval', (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const w = get(c.req.param('id')).waiting
    if (w?.kind !== 'approval' || !w.approvalId) return c.json(null) // nothing waiting (it was just answered): null, not an error the page would log
    const b = ctx.gate.pendingCard(w.approvalId)
    if (!b) return c.json(null)
    return c.json(b)
  })
  // Stop the current turn, keep the session (queued messages wait, paused). Unconfirmed after 10 s: the step says "Not responding" and `stop` below is the force stop.
  app.post('/api/claude-code/sessions/:id/interrupt', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const s = get(c.req.param('id'))
    if (s.live && (s.state === 'running' || s.state === 'waiting')) await interrupt(ctx, s.id)
    return c.json({ ok: true })
  })
  app.post('/api/claude-code/sessions/:id/resume-now', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    await resumeNow(ctx, get(c.req.param('id')).id)
    return c.json({ ok: true })
  })
  // "Send now" on the queued chip: held messages, and ones already in the CLI's queue, go in now (the step in flight is cut). Also Resume for a paused queue.
  app.post('/api/claude-code/sessions/:id/send-held', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    return c.json({ ok: true, ...(await sendHeldNow(ctx, get(c.req.param('id')).id)) })
  })
  // Answer or dismiss a question the agent asked without stopping (asides.ts).
  app.post('/api/claude-code/sessions/:id/aside', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const b = await c.req.json<{ askId?: unknown; answers?: unknown }>().catch(() => ({ askId: undefined, answers: undefined }))
    if (typeof b.askId !== 'string') throw new HttpError(400, 'Which question?')
    await answerAside(ctx, get(c.req.param('id')).id, b.askId, Array.isArray(b.answers) ? b.answers.map(String) : undefined)
    return c.json({ ok: true })
  })
  // Edit or Remove one waiting message (named by the log position of its "(queued)" row). 409 "Already sent" when the session read it meanwhile.
  app.post('/api/claude-code/sessions/:id/queued/:seq', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const seq = Number(c.req.param('seq'))
    if (!Number.isInteger(seq) || seq < 1) throw new HttpError(400, 'Bad message position')
    return c.json({ ok: true, ...(await withdrawQueued(ctx, get(c.req.param('id')).id, seq)) })
  })
  // Owner-only: the phone's Stop button goes through the widget action route, not this one.
  app.post('/api/claude-code/sessions/:id/stop', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    get(c.req.param('id'))
    await endSession(ctx, c.req.param('id'), { by: 'owner' }) // the same function a Bot's `code` end uses (endsession.ts)
    return c.json({ ok: true })
  })
  app.post('/api/claude-code/sessions/:id/resume', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Resume, true)
    get(c.req.param('id'))
    const r = await resume(ctx, c.req.param('id'), b.prompt, b.confirm, undefined, { from: 'owner' })
    return r ? c.json(r) : c.json(pub(get(c.req.param('id')), machineView(ctx)))
  })
  app.post('/api/claude-code/sessions/:id/refresh', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    get(c.req.param('id'))
    return c.json(pub(await refresh(ctx, c.req.param('id')), machineView(ctx)))
  })
  app.post('/api/claude-code/sessions/:id/discard', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    get(c.req.param('id'))
    return c.json(pub(await discard(ctx, c.req.param('id')), machineView(ctx)))
  })
  // The task's changes against the base it started from, per file with a capped patch (the card's Diff). Read-only.
  app.get('/api/claude-code/sessions/:id/diff', async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = get(c.req.param('id'))
    const other = onOtherComputer(ctx, s) // the folder is on a paired computer: read it there, never on this disk
    if (!other && !fs.existsSync(s.cwd)) throw new HttpError(409, 'The working folder is gone, so there is no diff to show.')
    if (s.vcs === 'none') throw new HttpError(409, 'Not a git folder: there is no diff to show. What changed each turn is listed in the session.')
    const q = c.req.query()
    const scope = q.scope === 'worktree' ? 'worktree' : 'branch'
    if (q.base !== undefined && !REF_OK.test(q.base)) throw new HttpError(400, 'That is not a branch name.')
    const tgt = other ? undefined : diffTarget(s, q.repo) // `?repo=` reads another repository of a multi-repository session
    const recorded = tgt ? tgt.base : s.result?.baseSha ?? s.ship?.baseSha ?? s.result?.base ?? s.ship?.base ?? repoOf(ctx, s.repoId)?.base
    const base = q.base ?? recorded
    // No recorded base: the working tree against HEAD still reads, so the view is never a dead 409.
    const use = scope === 'branch' && !base ? 'worktree' : scope
    const ctxN = q.u !== undefined && /^\d{1,4}$/.test(q.u) ? Number(q.u) : undefined
    try { return c.json({ base: use === 'worktree' ? 'HEAD' : q.base ?? (tgt ? tgt.base : s.result?.base ?? s.ship?.base) ?? base, files: await diffFiles(other ? gitOf(ctx, s) : tgt?.cwd ?? s.cwd, base ?? 'HEAD', { scope: use, ignoreWs: q.w === '1', context: ctxN, only: q.file }) }) } catch (e) { throw new HttpError(409, `The diff could not be read: ${errMsg(e).slice(0, 200)}`) }
  })
  // Branches the Diff view can compare against (local and remote), newest first.
  app.get('/api/claude-code/sessions/:id/refs', async (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const s = get(c.req.param('id'))
    const other = onOtherComputer(ctx, s)
    if (s.vcs === 'none' || (!other && !fs.existsSync(s.cwd))) return c.json({ refs: [] })
    try { return c.json({ refs: await refsOf(other ? gitOf(ctx, s) : diffTarget(s, c.req.query('repo'))?.cwd ?? s.cwd) }) } catch { return c.json({ refs: [] }) }
  })
  // Read-only: what is on disk for every stored session, with plain advice. Removes nothing.
  app.get('/api/claude-code/worktrees/report', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await buildReport(sessions(ctx).list().filter((s) => !s.remote && s.vcs !== 'none') /* plain folders have no git to report; */ /* their folders are not on this disk */, (id) => ({ label: repoOf(ctx, id)?.label ?? id, base: repoOf(ctx, id)?.base }), Date.now()))
  })
  /** Everything Tabs holds for a session, gone. */
  const forget = (id: string): void => {
    ctx.inbox.retract(`code:${id}`)
    sessions(ctx).del(id)
    noteDeleted(ctx, id)
    dropAll(ctx, id)
    dropJobFiles(ctx, id)
    dropImages(ctx, id)
    dropMedia(ctx, id)
    keepStarting(ctx, id, undefined)
    ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(id)
    dropFromIndex(ctx, id)
  }
  app.delete('/api/claude-code/sessions/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no // the iOS app never calls this route
    const s = get(c.req.param('id'))
    if (s.live) throw new HttpError(409, 'Stop the session first')
    if (s.scratch) throw new HttpError(409, 'A scratch session holds a folder. Delete it with "Delete scratch folder" (the owner confirms).') // never leaves a folder behind, and a phone cannot remove one
    await settled(s.id) // a measure still reading git (a Stop just before) would save the record again after the delete
    for (const k of sideChatsOf(ctx, s)) { // its side chats go first: one still on disk would count as sharing the worktree and keep it
      await stop(ctx, k.id, true)
      await settled(k.id)
      forget(k.id)
    }
    const rp = repoOf(ctx, s.repoId)
    let kept: string | undefined // a worktree git refused to remove (dirty, unmerged): unlocked so it is the owner's plain folder, and reported
    const wtQ = c.req.query('worktree') // the delete dialog's choice; absent (a Bot, a script) follows the setting
    const dropWt = wtQ === 'remove' || (wtQ !== 'keep' && config(ctx).deleteWorktreeWithThread !== 'never')
    if (s.taskRepos?.length && !s.remote) { // a multi-repository task folder: the other repositories' worktrees go (or are kept) with the first one
      if (dropWt) { const k = await removeTaskRepos(s); if (k.length) kept = k[0] } else for (const r of s.taskRepos) await git(r.path, ['worktree', 'unlock', r.cwd]).catch(() => {})
    }
    if (rp && !s.remote && s.branch && s.cwd !== rp.path && ownWorktree(s, rp.path) && !sharedWorktree(ctx, s)) {
      if (!dropWt) await git(rp.path, ['worktree', 'unlock', s.cwd]).catch(() => {}) // kept on purpose: no longer a session's, so the owner's plain folder
      else if (fs.existsSync(s.cwd)) await removeWorktree(rp.path, s.cwd, s.id).then(() => git(rp.path, ['branch', '-d', s.branch!])).catch(async () => { kept = s.cwd; await git(rp.path, ['worktree', 'unlock', s.cwd]).catch(() => {}) })
      else await git(rp.path, ['worktree', 'prune']).catch(() => {})
    }
    if (rp && ownWorktree(s, rp.path)) await prune(rp.path, s.id) // from the repo, even when the folder is already gone
    forget(s.id)
    if (c.req.query('purge') === '1' && s.sdkSessionId && !s.forkOnResume && !s.remote && !s.profile && (s.engine ?? 'claude-code') === 'claude-code') await sdkSessions.del(s.sdkSessionId, { dir: sdkCwd(s) }).catch(() => {}) // the owner asked to delete Claude Code's own transcript too; an adopted original is never touched
    return c.json({ ok: true, ...(kept ? { kept } : {}) })
  })
  app.get('/api/claude-code/sessions/:id/term', (c) => {
    const s = get(c.req.param('id'))
    if (!termReady(ctx, s.id)) {
      const all: CodeEvent[] = []
      let after = 0
      for (;;) {
        const batch = events(ctx, s.id, after, 1000)
        all.push(...batch)
        if (batch.length < 1000) break
        after = batch[batch.length - 1]!.seq
      }
      termSeed(ctx, s.id, all.map(codeEventText).join(''))
    }
    const q = Number(c.req.query('after'))
    return c.json(termRead(ctx, s.id, Number.isFinite(q) && q > 0 ? Math.floor(q) : 0))
  })
  // Live transcript: replay after `after`, then push. A `snapshot` frame means the gap is too big to replay; the client pages through GET /events.
  app.get('/api/claude-code/sessions/:id/events/stream', (c) => {
    const no = ownerOrPhone(c); if (no) return no
    const s = get(c.req.param('id'))
    const q = Number(c.req.query('after'))
    const after = Number.isFinite(q) && q > 0 ? Math.floor(q) : 0
    return streamSSE(c, async (stream) => {
      const send = enqueueSSE((event, data) => stream.writeSSE({ event, data }), { onClose: () => stream.abort() })
      const off = subscribeEvents(ctx, s.id, after, (e) => send('ev', e), (seq) => send('snapshot', { seq }))
      stream.onAbort(off)
      const partial = (sid: string, text: string | null) => { if (sid === s.id) send('partial', { text }) } // token streaming: the turn's text so far, never stored
      codeBus.on('partial', partial)
      stream.onAbort(() => void codeBus.off('partial', partial))
      const output = (sid: string, o: { id: string; text: string }) => { if (sid === s.id) send('output', o) } // a running command's tail (liveoutput.ts), never stored
      codeBus.on('output', output)
      stream.onAbort(() => void codeBus.off('output', output))
      stream.onAbort(trackSession(ctx, c.get('principal' as never) as Principal | undefined, () => stream.abort(), bearerOf(c)))
      while (!stream.aborted) {
        await stream.sleep(Number(process.env.TABS_SSE_HEARTBEAT_MS) || 15_000)
        if (!stream.aborted) await send.after(() => stream.write('event: ping\ndata: {}\n\n'))
      }
    })
  })
  app.get('/api/claude-code/sessions/:id/events', (c) => {
    const no = ownerOrPhone(c); if (no) return no // thinking text is new content: the home device and a paired iPhone only (the phone already reads the same text from /term)
    const s = get(c.req.param('id'))
    const n = (v: string | undefined, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d)
    return c.json(events(ctx, s.id, Math.max(n(c.req.query('after'), 0), 0), Math.min(Math.max(n(c.req.query('limit'), 200), 1), 1000)))
  })
}
