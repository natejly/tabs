import type { Ctx } from '../../ctx.js'
import { SCRATCH_WHY } from '@boathouse/protocol'
import { redactSecrets } from '../../redact.js'
import { errMsg } from '../../util.js'
import { doCommit, doPr, doPush, exclusive, gitView, og, suggestMessage } from './routes.git.js'
import { liveRec, note } from './runner.js'
import { sessions, type Rec } from './store.js'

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
  if (!s.scratch && s.ship?.mode === 'pr' && !s.ship.authorised && !o.approved) return stop("pushing needs the owner's approval, which was not given. Nothing was committed or pushed") // before any git: no half-done finish
  let { view, ship } = await gitView(ctx, s)
  const gate = view.can.commit && view.dirty ? view.can.commit : undefined
  if (gate) return stop(gate)
  if (view.dirty) {
    const secrets = view.changed.filter((f) => f.secret)
    if (secrets.length) {
      const list = secrets.slice(0, 20).map((f) => f.path).join(', ')
      // The owner reads this on the session card; nothing was staged or committed. They commit what they choose from the Git tab.
      return stop(`${secrets.length} file${secrets.length === 1 ? ' looks' : 's look'} like secrets and Boathouse never commits those automatically: ${list}. Nothing was committed or pushed. The owner can review and commit from the Git tab.`)
    }
    const m = await suggestMessage(ctx, s, view)
    done.push(await doCommit(ctx, s, view, ship, view.changed, m.message, 'Boathouse'))
    audit('commit', view.branch)
    ;({ view, ship } = await gitView(ctx, cur(ctx, id)!))
  }
  if (s.scratch) return `${done.join(' ')} ${SCRATCH_WHY}: nothing was pushed.`.trim()
  const rec = cur(ctx, id)!.ship // what the owner's start approved: a task started as branch-only stays branch-only, whatever a CLI could do now
  if (rec?.mode !== 'pr') return `${done.join(' ')} Nothing was pushed: ${rec?.why ?? 'pushing is not possible here'}.`.trim()
  if (!view.pushed) {
    if (view.can.push) return `${done.join(' ')} ${view.can.push.startsWith('Nothing to push') ? 'Nothing to commit or push.' : `Nothing was pushed: ${view.can.push}`}`.trim()
    done.push(await doPush(ctx, cur(ctx, id)!, view, ship, 'Boathouse'))
    audit('push', view.branch)
    ;({ view, ship } = await gitView(ctx, cur(ctx, id)!))
  }
  const fresh = cur(ctx, id)!
  if (view.pr?.state === 'open') return `${done.join(' ')} The pull request is already open: ${view.pr.url}`.trim()
  if (view.can.pr) return `${done.join(' ')} No pull request was opened: ${view.can.pr}`.trim()
  const subject = (await og(fresh.cwd, ['log', '-n', '1', '--format=%s']).catch(() => '')).trim().replace(/^[-@]+/, '') || fresh.title.replace(/^[-@]+/, '')
  const said = redactSecrets(fresh.lastText ?? '').trim().slice(0, 3000)
  const body = `Opened by Boathouse for the coding session "${fresh.title.replace(/[\r\n]+/g, ' ').slice(0, 100)}".${said ? `\n\nThe worker's own summary (not checked by Boathouse):\n\n${said}` : ''}`
  done.push(await doPr(ctx, fresh, view, ship, { title: subject.slice(0, 300), body }, 'Boathouse'))
  audit('pr', view.branch)
  return done.join(' ')
}
