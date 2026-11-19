import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { SCRATCH_WHY } from '@boathouse/protocol'
import { redactSecrets } from '../../redact.js'
import { errMsg } from '../../util.js'
import type { CodeGitView } from './routes.git.js'
import { doCommit, doPr, doPush, exclusive, gitView, isSecretPath, og, suggestMessage } from './routes.git.js'
import { liveRec, note } from './runner.js'
import { ownWorktree } from './ship.js'
import { repoOf, sessions, type Rec } from './store.js'

const MAX_FILE = 5 * 1024 * 1024
/** Still working? A turn that started during the finish makes a commit catch half-written files. */
const busyNow = (s: Rec): boolean => !!s.live && (s.state === 'running' || s.state === 'waiting' || s.state === 'queued')
/** Boathouse's own commit and push never run repo hooks, whatever the repo opted into for the owner's buttons: a hook the worker wrote would run with the server's keys. */
const noHooks = (v: CodeGitView): CodeGitView => ({ ...v, hooks: false })
const scrub = (ctx: Ctx, t: string): string => redactSecrets(ctx.vault?.scrubAll?.(t) ?? t)

/** File text for the scan. UTF-16 with a byte-order mark is decoded first: its NUL-spread letters would hide every pattern from a utf8 read. */
function text(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2, 2 + ((b.length - 2) & ~1))).swap16().toString('utf16le') // swap16 needs whole code units
  return b.toString('utf8')
}

/** The committed diff of the branch (`git diff <base>..HEAD`, shapes pinned in routes.git.ts): files whose names look secret or whose ADDED lines (of every section, parsed or not) look like secrets. Fails closed: anything it cannot account for is a stop. */
function unsafeCommitted(ctx: Ctx, patch: string, names: string[]): string | undefined {
  const sections = patch.split(/^(?=diff --git )/m)
  if (sections[0] !== undefined && !sections[0].startsWith('diff --git ') && sections[0].trim()) return 'the diff had text that is not part of any file, so it could not be checked'
  const parts = sections.filter((x) => x.startsWith('diff --git '))
  if (parts.length !== names.length) return `the diff shows ${parts.length} files but git lists ${names.length}, so it could not be checked`
  const bad = new Set(names.filter((n) => isSecretPath(n)))
  parts.forEach((part, i) => {
    const lines = part.split('\n')
    const h = lines.findIndex((l) => l.startsWith('@@'))
    const added = h < 0 ? '' : lines.slice(h).filter((l) => l.startsWith('+')).map((l) => l.slice(1)).join('\n') // after the first hunk header every `+` line is content, even `+++ x`
    if (scrub(ctx, added) !== added) bad.add(names[i]!)
  })
  const list = [...bad]
  return list.length ? `${list.length} file${list.length === 1 ? ' in' : 's in'} the branch's commits look${list.length === 1 ? 's' : ''} like secrets or contain a key, token or password: ${list.slice(0, 20).join(', ')}` : undefined
}
const BASE = /^(?:[0-9a-f]{40}|origin\/[\w][\w./-]{0,150})$/

/** Why these changes cannot be committed automatically, or undefined: a secret-looking name or content, a nested repo, a link, or a file over the cap. Reads the working files, never follows a link. */
function unsafe(ctx: Ctx, cwd: string, files: CodeGitView['changed']): string | undefined {
  const names: string[] = [], content: string[] = [], nested: string[] = [], big: string[] = []
  for (const f of files) {
    if (f.secret) { names.push(f.path); continue }
    if (f.status === 'D') continue
    const abs = path.join(cwd, f.path)
    let st: fs.Stats
    try { st = fs.lstatSync(abs) } catch { continue }
    if (st.isDirectory()) { nested.push(f.path); continue } // a nested repo (a gitlink): its files are not ours to commit
    if (st.isSymbolicLink()) { const t = scrub(ctx, fs.readlinkSync(abs)); if (t !== fs.readlinkSync(abs)) content.push(f.path); continue }
    if (st.size > MAX_FILE) { big.push(f.path); continue }
    const t = text(fs.readFileSync(abs))
    if (scrub(ctx, t) !== t) content.push(f.path)
  }
  const list = (a: string[]): string => a.slice(0, 20).join(', ')
  if (names.length) return `${names.length} file${names.length === 1 ? ' looks' : 's look'} like secrets and Boathouse never commits those automatically: ${list(names)}`
  if (content.length) return `${content.length} file${content.length === 1 ? ' contains' : 's contain'} text that looks like a key, token or password: ${list(content)}`
  if (nested.length) return `${list(nested)} is a nested git repository, which Boathouse does not commit automatically`
  if (big.length) return `${list(big)} is over ${MAX_FILE / 1024 / 1024} MB, too large to commit automatically`
  return undefined
}

const cur = (ctx: Ctx, id: string): Rec | undefined => liveRec(ctx, id) ?? sessions(ctx).get(id)

/**
 * `code finish` for an engine whose worker cannot commit or push (Codex): Boathouse does the git itself, with the owner buttons' own pinned paths
 * (routes.git.ts doCommit / doPush / doPr), so every rule is the same: no secret-looking file is committed, no force, only the task branch, and the push needs the start card's
 * `authorised` or this call's approved card. Never merges. Each stop says plainly what was and was not done; nothing is skipped silently.
 */
export async function shipItself(ctx: Ctx, id: string, o: { /** The owner approved this finish's push card (the loop's proof, not a model flag). */ approved: boolean; botId: string }): Promise<string> {
  const s0 = cur(ctx, id)
  if (!s0) throw new Error('No such session')
  if (s0.live && (s0.state === 'running' || s0.state === 'waiting' || s0.state === 'queued')) return `Not finished: "${s0.title}" is still working. Wait for its turn to end (code_status), then finish it.`
  try { return await exclusive(s0, () => run(ctx, id, o)) } catch (e) { return `Not finished: ${redactSecrets(errMsg(e))}` } // only the folder lock can throw here: run reports its own steps
}

async function run(ctx: Ctx, id: string, o: { approved: boolean; botId: string }): Promise<string> {
  const done: string[] = []
  try { return await steps(ctx, id, o, done) } catch (e) { const why = redactSecrets(errMsg(e)); note(ctx, cur(ctx, id)!, `Finish stopped: ${why}`); return `${done.join(' ')} Not finished: ${why}`.trim() } // a refused or failed step: its reason, with what was already done
}

async function steps(ctx: Ctx, id: string, o: { approved: boolean; botId: string }, done: string[]): Promise<string> {
  const s = cur(ctx, id)!
  const stop = (why: string): string => { note(ctx, cur(ctx, id)!, `Finish stopped: ${why}`); return `${done.length ? `${done.join(' ')} ` : ''}Not finished: ${why}` }
  const audit = (action: string, branch?: string): void => void ctx.audit.log('code_git', s.agentId, { sessionId: s.id, action, branch, by: 'bot', botId: o.botId })
  if (!s.scratch && s.ship?.mode === 'pr' && (!s.ship.authorised || s.tainted) && !o.approved) return stop("pushing needs the owner's approval, which was not given. Nothing was committed or pushed") // before any git: no half-done finish
  let { view, ship } = await gitView(ctx, s)
  view = noHooks(view)
  const gate = view.can.commit && view.dirty ? view.can.commit : undefined
  if (gate) return stop(gate)
  if (view.dirty) {
    if (!ownWorktree(s, repoOf(ctx, s.repoId)?.path)) return stop('this is not a task worktree Boathouse made, so the folder may hold the owner\'s own work. Nothing was committed or pushed. Commit from the Git tab')
    const bad = unsafe(ctx, s.cwd, view.changed)
    if (bad) return stop(`${bad}. Nothing was committed or pushed. The owner can review and commit from the Git tab.`) // the owner reads this on the session card
    const m = await suggestMessage(ctx, s, view)
    if (busyNow(cur(ctx, id)!)) return stop('the session started working again, so a commit could catch half-written files. Nothing was committed')
    done.push(await doCommit(ctx, s, view, ship, view.changed, m.message, 'Boathouse'))
    audit('commit', view.branch)
    ;({ view, ship } = await gitView(ctx, cur(ctx, id)!)); view = noHooks(view)
  }
  if (s.scratch) return `${done.join(' ')} ${SCRATCH_WHY}: nothing was pushed.`.trim()
  const rec = cur(ctx, id)!.ship // what the owner's start approved: a task started as branch-only stays branch-only, whatever a CLI could do now
  if (rec?.mode !== 'pr') return `${done.join(' ')} Nothing was pushed: ${rec?.why ?? 'pushing is not possible here'}.`.trim()
  if (!view.pushed) {
    if (view.can.push) return `${done.join(' ')} ${view.can.push.startsWith('Nothing to push') ? 'Nothing to commit or push.' : `Nothing was pushed: ${view.can.push}`}`.trim()
    if (busyNow(cur(ctx, id)!)) return stop('the session started working again. Nothing more was done')
    const from = cur(ctx, id)!.ship?.baseSha ?? cur(ctx, id)!.result?.baseSha ?? cur(ctx, id)!.ship?.base
    if (!from || !BASE.test(from)) return stop(`the branch's base ${from ? 'is not a plain commit or origin branch' : 'is not recorded'}, so its commits could not be checked for secrets. Nothing was pushed. The owner can review and push from the Git tab`)
    const range = `${from}..HEAD`
    const [patch, nameZ] = await Promise.all([
      og(s.cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--text', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', range, '--'], { maxBuffer: 32 * 1024 * 1024 }).catch(() => undefined),
      og(s.cwd, ['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', range, '--']).catch(() => undefined),
    ])
    if (patch === undefined || nameZ === undefined) return stop('the branch\'s commits could not be read to check them for secrets. Nothing was pushed')
    const bad = unsafeCommitted(ctx, patch, nameZ.split('\0').filter(Boolean))
    if (bad) return stop(`${bad}. Nothing was pushed. The owner can review the commits and push from the Git tab.`)
    done.push(await doPush(ctx, cur(ctx, id)!, view, ship, 'Boathouse'))
    audit('push', view.branch)
    ;({ view, ship } = await gitView(ctx, cur(ctx, id)!)); view = noHooks(view)
  }
  const fresh = cur(ctx, id)!
  if (view.pr?.state === 'open') return `${done.join(' ')} The pull request is already open: ${view.pr.url}`.trim()
  if (view.can.pr) return `${done.join(' ')} No pull request was opened: ${view.can.pr}`.trim()
  const clean = (t: string): string => t.replace(/[\r\n]+/g, ' ').trim().replace(/^[-@\s]+/, '')
  const subject = clean(await og(fresh.cwd, ['log', '-n', '1', '--format=%s']).catch(() => '')) || clean(fresh.title) || view.branch || 'Update'
  const said = scrub(ctx, fresh.lastText ?? '').trim().slice(0, 3000)
  const body = scrub(ctx, `Opened by Boathouse for the coding session "${fresh.title.replace(/[\r\n]+/g, ' ').slice(0, 100)}".${said ? `\n\nThe worker's own summary (not checked by Boathouse):\n\n${said}` : ''}`)
  done.push(await doPr(ctx, fresh, view, ship, { title: subject.slice(0, 300), body }, 'Boathouse'))
  audit('pr', view.branch)
  return done.join(' ')
}
