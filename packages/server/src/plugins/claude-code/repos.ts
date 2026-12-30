import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODE_ENGINE_LABELS, CODE_LOCAL_MACHINE, type Agent, type CodeConfig, type CodeRepo } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { candidates } from './candidates.js'
import { git } from './git.js'
import { HOME_SECRET_DIRS, SECRET, secretDest } from './secretpaths.js'
import { visibleTo } from './control.js'
import { isServerMachine, listCodeMachines, machineLabel, remoteExec, resolveMachine, shq } from './machines.js'
import { config, saveConfig, sessions } from './store.js'
import { PEER_PREFIX, peerForMachine, relayJson } from './peers.js'

export const isRepo = (p: string): boolean => path.isAbsolute(p) && fs.existsSync(path.join(p, '.git'))
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }

/** The repo's computer; a record without one is the server's own. */
export const repoMachine = (r: { machineId?: string }): string => r.machineId ?? CODE_LOCAL_MACHINE
const sameMachine = (ctx: Ctx, a: string | undefined, b: string | undefined): boolean => (isServerMachine(ctx, a) && isServerMachine(ctx, b)) || a === b || (!!peerForMachine(ctx, a) && peerForMachine(ctx, a)?.id === peerForMachine(ctx, b)?.id)
/** A path compares by realpath only where the server can see it; on another computer it is the string the daemon reported. */
const samePath = (ctx: Ctx, machineId: string | undefined, a: string, b: string): boolean => (isServerMachine(ctx, machineId) ? real(a) === real(b) : a === b)

/** A configured repo by id or label (any case) or by its absolute path (on `machineId`, default the server's own). */
/** An approved project by id, name or path. With `machineId` only that computer's: two computers often have a project of the same name. */
export function matchRepo(ctx: Ctx, v: string | undefined, machineId?: string): CodeRepo | undefined {
  const q = v?.trim()
  if (!q) return
  const l = q.toLowerCase()
  return config(ctx).repos.find((r) => (!machineId || sameMachine(ctx, r.machineId, machineId)) && (r.id.toLowerCase() === l || r.label.toLowerCase() === l || (path.isAbsolute(q) && sameMachine(ctx, r.machineId, machineId) && samePath(ctx, machineId, r.path, q))))
}

/** Is `p` the top of a git work tree on that computer? The server's own folders are read directly; any other computer is asked through its daemon, never the server's fs. */
export async function isRepoOn(ctx: Ctx, machineId: string | undefined, p: string): Promise<boolean> {
  if (isServerMachine(ctx, machineId)) return isRepo(p)
  if (!path.posix.isAbsolute(p) && !/^[A-Za-z]:[\\/]/.test(p)) return false
  return (await remoteExec(ctx, machineId!, `test -e ${shq(p + '/.git')}`).catch(() => ({ exitCode: 1 }))).exitCode === 0
}

/** A record's version control: missing means git (every folder approved before plain folders existed). */
export const vcsOf = (r: { vcs?: 'git' | 'none' } | undefined): 'git' | 'none' => r?.vcs ?? 'git'

const isAbs = (p: string): boolean => path.posix.isAbsolute(p) || path.win32.isAbsolute(p)
/** Is `p` an existing folder on that computer? The server's own through its fs, any other through its daemon. */
export async function dirOn(ctx: Ctx, machineId: string | undefined, p: string): Promise<boolean> {
  if (!isAbs(p)) return false
  if (isServerMachine(ctx, machineId)) { try { return fs.statSync(p).isDirectory() } catch { return false } }
  return (await remoteExec(ctx, machineId!, `test -d ${shq(p)}`).catch(() => ({ exitCode: 1 }))).exitCode === 0
}

/** Why a folder may not be a coding folder (credentials live there), or undefined. The same secret-folder policy as everywhere else; on another computer it is applied to that computer's home. */
export async function secretReason(ctx: Ctx, machineId: string | undefined, p: string): Promise<string | undefined> {
  const why = (what: string): string => `${what} holds credentials, keys or sign-in data, so Tabs will not open a coding session there. Pick a project folder instead.`
  if (isServerMachine(ctx, machineId)) { const hit = secretDest(ctx.cfg.dataRoot, p); return hit ? why(`"${hit}"`) : undefined }
  const h = (await remoteExec(ctx, machineId!, 'printf %s "$HOME"').catch(() => ({ stdout: '' }))).stdout.trim()
  const low = p.replace(/\/+$/, '').toLowerCase()
  const hit = h ? HOME_SECRET_DIRS.find((d) => { const s = `${h.replace(/\/+$/, '')}/${d}`.toLowerCase(); return low === s || low.startsWith(`${s}/`) }) : undefined
  return hit ? why(`"${hit}"`) : SECRET.test(p) ? why(`"${path.posix.basename(p)}"`) : undefined
}

/** Detect what a folder is now, so a record whose folder gained or lost its `.git` is corrected when a session starts. Saves the change. */
export async function redetect(ctx: Ctx, repo: CodeRepo): Promise<CodeRepo> {
  if (!(await dirOn(ctx, repo.machineId, repo.path))) return repo // gone or its computer is offline: keep what we knew, the start says why
  const now: 'git' | 'none' = (await isRepoOn(ctx, repo.machineId, repo.path)) ? 'git' : 'none'
  if (now === vcsOf(repo)) return repo
  const cfg = config(ctx)
  const next: CodeRepo = { ...repo, vcs: now }
  saveConfig(ctx, { ...cfg, repos: cfg.repos.map((x) => (x.id === repo.id ? next : x)) })
  return next
}

const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'repo'

/** Add a folder to the approved list (idempotent): a git repo (branches, worktrees, PRs) or any other existing folder (works in place). Only owner paths call this: the panel, the folder browser, or a click on a card. */
export async function addRepo(ctx: Ctx, p: string, label?: string, machineId?: string, existingOnly = false): Promise<{ cfg: CodeConfig; repo: CodeRepo }> {
  const local = isServerMachine(ctx, machineId)
  if (!isAbs(p)) throw new HttpError(400, 'Pick a folder: an absolute path.')
  if (!(await dirOn(ctx, machineId, p))) throw new HttpError(400, `That folder does not exist${local ? '' : ` on ${machineLabel(ctx, machineId)}`}.`)
  const bad = await secretReason(ctx, machineId, p)
  if (bad) throw new HttpError(400, bad)
  // Git: where the work tree starts and its base branch. A folder with a .git that git cannot read is treated as a plain folder.
  const run = async (args: string[]): Promise<string> => {
    if (local) return (await git(p, args).catch(() => '')).trim()
    const r = await remoteExec(ctx, machineId!, `git -C ${shq(p)} ${args.join(' ')}`).catch(() => ({ exitCode: 1, stdout: '' }))
    return r.exitCode === 0 ? r.stdout.trim() : ''
  }
  const gitTop = (await isRepoOn(ctx, machineId, p)) ? await run(['rev-parse', '--show-toplevel']) : ''
  const vcs: 'git' | 'none' = gitTop ? 'git' : 'none'
  const top = local ? real(gitTop || p) : gitTop || p.replace(/(.)\/+$/, '$1')
  if (local && !fs.existsSync(top)) throw new HttpError(400, 'That folder does not exist.')
  const bad2 = top === p ? undefined : await secretReason(ctx, machineId, top)
  if (bad2) throw new HttpError(400, bad2)
  const cfg = config(ctx)
  const have = cfg.repos.find((r) => (local ? isServerMachine(ctx, r.machineId) && fs.existsSync(r.path) && real(r.path) === top : r.machineId === machineId && r.path === top))
  if (have) return { cfg, repo: have }
  if (existingOnly) throw new HttpError(403, 'The tabs command cannot add a new folder. Add it in the app first.')
  const name = top.split(/[\\/]/).filter(Boolean).pop() ?? 'repo'
  const slug = slugOf(name)
  let id = slug
  for (let n = 2; cfg.repos.some((r) => r.id === id); n++) id = `${slug}-${n}`
  let base = ''
  if (vcs === 'git') {
    const at = async (args: string[]): Promise<string> => (local ? (await git(top, args).catch(() => '')).trim() : (await remoteExec(ctx, machineId!, `git -C ${shq(top)} ${args.join(' ')}`).catch(() => ({ exitCode: 1, stdout: '' }))).stdout.trim())
    const origin = await at(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
    const cur = await at(['rev-parse', '--abbrev-ref', 'HEAD'])
    base = origin || (cur && cur !== 'HEAD' ? cur : 'origin/main')
  }
  const repo: CodeRepo = { id, label: label ?? name, path: top, ...(local ? {} : { machineId }), base, ...(vcs === 'none' ? { vcs } : {}) }
  saveConfig(ctx, { ...cfg, repos: [...cfg.repos, repo] })
  return { cfg: config(ctx), repo }
}

/** A folder on a linked server's computer that has no daemon here: its own server is asked (browse) whether the folder exists. The record is only a pointer; the start sends its path there and that server approves it itself. */
export async function addPeerRepo(ctx: Ctx, machineId: string, p: string): Promise<{ cfg: CodeConfig; repo: CodeRepo }> {
  const peer = peerForMachine(ctx, machineId)
  if (!peer) throw new HttpError(409, 'That computer is not paired with this server.')
  if (!isAbs(p)) throw new HttpError(400, 'Pick a folder: an absolute path.')
  const r = await relayJson(ctx, peer, 'GET', `/api/claude-code/browse?path=${encodeURIComponent(p)}`, undefined, 20_000)
  if (!r.ok) throw new HttpError(400, `That folder cannot be opened on ${peer.name}: ${r.message}`.slice(0, 300))
  const info = r.body as { path?: string; repo?: boolean } | null
  const top = (info?.path || p).replace(/(.)\/+$/, '$1')
  const cfg = config(ctx)
  const have = cfg.repos.find((x) => x.machineId === machineId && x.path === top)
  if (have) return { cfg, repo: have }
  const name = top.split(/[\\/]/).filter(Boolean).pop() ?? 'repo'
  const slug = slugOf(name)
  let id = slug
  for (let n = 2; cfg.repos.some((x) => x.id === id); n++) id = `${slug}-${n}`
  const repo: CodeRepo = { id, label: name, path: top, machineId, base: info?.repo ? 'origin/main' : '', ...(info?.repo ? {} : { vcs: 'none' as const }) }
  saveConfig(ctx, { ...cfg, repos: [...cfg.repos, repo] })
  return { cfg: config(ctx), repo }
}

export type Resolved = { repo: CodeRepo } | { unapproved: { path: string; label: string } } | { ask: string }
const names = (xs: { label: string }[]): string => xs.map((x) => x.label).join(', ')
/** `~` expanded on the computer the path is for: the server's own home, or the one the daemon's shell reports. */
const expandOn = async (ctx: Ctx, machineId: string, p: string): Promise<string> => {
  if (p !== '~' && !p.startsWith('~/')) return p
  if (isServerMachine(ctx, machineId)) return home(p)
  const h = (await remoteExec(ctx, machineId, 'printf %s "$HOME"').catch(() => ({ stdout: '' }))).stdout.trim()
  return h ? path.posix.join(h, p.slice(1)) : p
}
const home = (p: string): string => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p)
const byName = <T extends { label: string }>(xs: T[], q: string): T[] => {
  const l = q.toLowerCase()
  const exact = xs.filter((x) => x.label.toLowerCase() === l)
  return exact.length ? exact : xs.filter((x) => x.label.toLowerCase().includes(l))
}

/** The folder a start means, decided here so the Bot never needs a picker: a name or path from the brief, else this Bot's last repo, else the only approved one. A folder not yet approved comes back as `unapproved` (the owner OKs it in chat); anything unclear comes back as `ask`, plain words for the Bot to put to the owner. */
export async function resolveRepo(ctx: Ctx, agentId: string, asked: string | undefined, onMachine?: string): Promise<Resolved> {
  const machine = onMachine ?? resolveMachine(ctx).id // a Bot names a folder on the computer the owner last used
  const all = config(ctx)
  const cfg = { ...all, repos: all.repos.filter((r) => sameMachine(ctx, r.machineId, machine)) } // only this computer's folders
  const q = asked?.trim() ? await expandOn(ctx, machine, asked.trim()) : undefined
  if (!q) {
    const last = sessions(ctx).list(agentId).sort((a, b) => b.createdAt - a.createdAt).map((s) => cfg.repos.find((r) => r.id === s.repoId)).find(Boolean)
    const one = cfg.repos.length === 1 ? cfg.repos[0] : undefined
    const r = last ?? one
    return r ? { repo: r } : { ask: cfg.repos.length ? `Which repo should this run in? Approved: ${names(cfg.repos)}. Ask the owner in plain words, then call code start again with the name.` : 'No repo is approved yet. Ask the owner in plain words which folder to work in, then call code start again with its path.' }
  }
  const hit = matchRepo(ctx, q, machine)
  if (hit) return { repo: hit }
  if (path.isAbsolute(q)) { // any existing folder can be asked about; the owner's Allow click approves it, git or not
    if (!(await dirOn(ctx, machine, q))) return { ask: `${q} is not a folder on that computer. Ask the owner which folder they mean.` }
    const bad = await secretReason(ctx, machine, q)
    return bad ? { ask: `${bad} Ask the owner which folder they mean.` } : { unapproved: { path: q, label: path.basename(q) } }
  }
  const have = byName(cfg.repos, q)
  if (have.length === 1) return { repo: have[0]! }
  if (have.length > 1) return { ask: `"${q}" fits more than one repo: ${names(have)}. Ask the owner which one.` }
  const extra = !isServerMachine(ctx, machine) ? [] : byName(await candidates(cfg.repos.map((r) => r.path)).catch(() => []), q)
  if (extra.length === 1) return { unapproved: { path: extra[0]!.path, label: extra[0]!.label } }
  return { ask: extra.length ? `"${q}" fits more than one folder: ${names(extra)}. Ask the owner which one.` : `No repo called "${q}". Approved: ${names(cfg.repos) || 'none'}. Ask the owner in plain words which folder they mean.` }
}

/** The computer a Bot's `machine` names, among those that can run coding sessions. Same plain errors as the host tools; the owner's Run on dropdown never enters. */
export function codeMachineNamed(ctx: Ctx, ref: string): string {
  const { machines } = listCodeMachines(ctx)
  const want = ref.trim().toLowerCase()
  const row = machines.find((m) => m.id === ref.trim() || m.label.toLowerCase() === want)
  if (!row) { ctx.bridge.named(ref); throw new HttpError(409, `No computer called "${ref}" can run coding sessions. ${canRunList(ctx)}`) } // named() throws its own list for an unknown or offline one
  if (!row.canRun) throw new HttpError(409, `${row.reason ?? `${row.label} cannot run coding sessions.`} ${canRunList(ctx)}`)
  return row.id
}
const canRunList = (ctx: Ctx): string => `Computers that can run coding sessions: ${listCodeMachines(ctx).machines.filter((m) => m.canRun).map((m) => `"${m.label}"`).join(', ') || 'none'}.`

/** Offline computers first, plainly: the owner most needs to hear that a machine which may hold the folder could not be asked. */
const offlineLead = (machines: { label: string; online: boolean }[], q: string): string => machines.filter((m) => !m.online).map((m) => `${m.label} is offline, so ${q} couldn't be checked there. `).join('')

type Placed = Resolved & { machine?: string }
/**
 * Where a Bot's coding session goes, and which folder. Never the owner's last-used picker: explicit `machine`; else the computer the repo lives on (an approved repo's
 * own, or the one whose disk has the path, asked through its daemon; several: the cloud one); else the Bot's Run work on rule (Auto = cloud).
 */
export async function resolveBotRepo(ctx: Ctx, agent: Agent, asked: string | undefined, ref?: string): Promise<Placed> {
  const withM = (r: Resolved, machine: string): Placed => ({ ...r, ...('unapproved' in r ? { machine } : {}) })
  if (ref?.trim()) { const m = codeMachineNamed(ctx, ref); return withM(await resolveRepo(ctx, agent.id, asked, m), m) }
  const { machines } = listCodeMachines(ctx)
  const up = machines.filter((m) => m.canRun)
  const q = asked?.trim()
  const dflt = (): string => { // the Bot's own rule: pinned computer, else Run work on, Auto = cloud; a computer that cannot run coding means the server's own
    const b = ctx.bridge.resolveBox(agent, ctx.settings.get(), { interactive: false })?.machine
    return up.find((m) => m.id === b?.machineId)?.id ?? up.find((m) => m.server)?.id ?? CODE_LOCAL_MACHINE
  }
  const repoOn = (r: CodeRepo): Placed => {
    const row = machines.find((m) => sameMachine(ctx, m.id, repoMachine(r)))
    return row?.canRun ? { repo: r, machine: row.id } : { ask: `"${r.label}" lives on ${machineLabel(ctx, r.machineId)}, which is ${row ? 'offline or cannot run coding sessions' : 'no longer paired'} right now. Ask the owner, or pass \`machine\` to work in a copy on another computer.` }
  }
  if (!q || !(path.isAbsolute(q) || q.startsWith('~'))) {
    const repos = config(ctx).repos // approved folders on every computer
    if (!q) {
      const last = sessions(ctx).list(agent.id).sort((a, b) => b.createdAt - a.createdAt).map((s) => repos.find((r) => r.id === s.repoId)).find(Boolean)
      const r = last ?? (repos.length === 1 ? repos[0] : undefined)
      return r ? repoOn(r) : { ask: repos.length ? `Which repo should this run in? Approved: ${names(repos)}. Ask the owner in plain words, then call code start again with the name.` : 'No repo is approved yet. Ask the owner in plain words which folder to work in, then call code start again with its path.' }
    }
    const hit = matchRepo(ctx, q)
    if (hit) return repoOn(hit)
    const have = byName(repos, q)
    if (have.length === 1) return repoOn(have[0]!)
    if (have.length > 1) return { ask: `"${q}" fits more than one repo: ${have.some((r) => !sameMachine(ctx, r.machineId, have[0]!.machineId)) ? have.map((r) => `${r.label} (on ${machineLabel(ctx, r.machineId)})`).join(', ') : names(have)}. Ask the owner which one.` }
    const first = dflt() // a name is looked for on every computer that can run coding, the default one's answer winning a tie
    const tried = await Promise.all(up.map(async (m) => ({ m, r: await resolveRepo(ctx, agent.id, q, m.id) })))
    const won = tried.find((x) => x.m.id === first && !('ask' in x.r)) ?? tried.find((x) => !('ask' in x.r))
    if (won) return withM(won.r, won.m.id)
    if (tried.length < 2 && !offlineLead(machines, q)) return withM(tried[0]?.r ?? (await resolveRepo(ctx, agent.id, q, first)), first)
    return { ask: `${offlineLead(machines, q)}${tried.map((x) => `${x.m.label}: ${'ask' in x.r ? x.r.ask : ''}`).join(' ')}` }
  }
  // A path: which computers have it? Approved there, or a folder on its disk.
  const probe = up // `~` is expanded on each computer by itself
  const seen = await Promise.all(probe.map(async (m) => {
    const p = await expandOn(ctx, m.id, q)
    if (matchRepo(ctx, p, m.id)) return { m }
    if (!(await dirOn(ctx, m.id, p))) return { m, why: `no folder at that path${p !== q ? ` (${p})` : ''}` }
    return (await secretReason(ctx, m.id, p)) ? { m, why: 'a folder holding credentials, which coding sessions never open' } : { m }
  }))
  const found = seen.filter((x) => !x.why).map((x) => x.m)
  if (!found.length) return { ask: `${offlineLead(machines, q)}${q} is not a folder I can use on any computer I checked: ${seen.map((x) => `${x.m.label}: ${x.why}`).join('; ') || 'none online'}.${machines.some((m) => m.online && !m.canRun) ? ` Cannot run coding sessions, so not checked: ${machines.filter((m) => m.online && !m.canRun).map((m) => m.label).join(', ')}.` : ''} Ask the owner which folder they mean.` }
  const cloud = ctx.bridge.cloudMachine(ctx.bridge.localMachine(agent.id, false))
  const m = (found.length > 1 ? found.find((x) => x.server || x.id === cloud?.machineId) : undefined) ?? found[0]!
  return withM(await resolveRepo(ctx, agent.id, q, m.id), m.id)
}

/** Names only, stable order: the short list the Bot picks from. */
export const repoNames = (ctx: Ctx): string[] => config(ctx).repos.map((r) => r.label).sort((a, b) => a.localeCompare(b)).slice(0, 12)

/** The Bot's per-turn line: the repos it can name, and what is running now (so "also run the tests" needs no status call, and the Bot never starts a second session by mistake). */
export function codeContext(ctx: Ctx, agentId: string): string | undefined {
  const n = repoNames(ctx)
  const live = visibleTo(ctx, agentId).filter((s) => s.live).slice(0, 4).map((s) => `"${s.title.slice(0, 50)}" (${s.repoId}, ${CODE_ENGINE_LABELS[s.engine ?? 'claude-code']})`)
  const ms = listCodeMachines(ctx).machines
  const comps = ms.length > 1 ? `Computers for code start (pass \`machine\`; sessions default to where the repo is, never the owner's Run on dropdown): ${ms.map((m) => `${m.label} (${m.canRun ? 'can run coding sessions' : m.reason ?? 'cannot run coding sessions'})`).join(', ')}.` : ''
  const out = [n.length ? `Repos for code start: ${n.join(', ')}.` : '', comps, live.length ? `Running now: ${live.join('; ')}.` : ''].filter(Boolean).join(' ')
  return out || undefined
}
