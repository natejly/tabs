import type { Ctx } from '../../ctx.js'
import { rawCtx } from '../../rawctx.js'
import { push } from '../notify/push.js'
import { actionsOf, logActivity, logOf, saveSettings, settingsOf, type LogRow } from './state.js'

/** Text that may echo untrusted content (a commit subject, a PR title): no links, tags or backticks reach the card. */
const clean = (t: string): string => t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(https?|ftp|file):\/\/\S*|www\.\S+/gi, '(link removed)').replace(/[<>\[\]`]/g, '')
const fmt = (r: LogRow[]): string => r.slice(-8).map((x) => `- ${clean(x.text)}`).join('\n')

/** "While you were away": what changed, what the Bot did, PRs opened and what needs the owner, since the last digest. Undefined when nothing happened. */
export function buildDigest(ctx: Ctx, agentId: string, since: number): { text: string; needs: number; count: number } | undefined {
  const rows = logOf(ctx).list(agentId).filter((r) => r.at > since && r.kind !== 'digest')
  // Core tool approvals an unattended run is waiting on (they never expire) are the owner's to answer too.
  // ctx.approvals is kernel-only: the job and the route run with the plugin's scoped ctx, which throws on it, so read it raw (a read-only list).
  const core = rawCtx(ctx).approvals.pending().filter((a) => a.botId === agentId).map((a) => ({ title: a.title, why: a.summary || 'Waiting for your OK' }))
  const pending = [...actionsOf(ctx).list(agentId).filter((a) => a.status === 'pending'), ...core]
  const notable = rows.filter((r) => r.notable)
  if (!notable.length && !pending.length) return undefined
  const changed = notable.filter((r) => r.kind === 'watch' || r.kind === 'wake')
  const did = notable.filter((r) => ['run', 'commit', 'note', 'approved', 'denied', 'stop', 'wipe'].includes(r.kind))
  const prs = notable.filter((r) => r.kind === 'pr')
  const stuck = notable.filter((r) => r.kind === 'blocked' || r.kind === 'budget')
  const parts = [
    changed.length && `**What changed**\n${fmt(changed)}`,
    did.length && `**What I did**\n${fmt(did)}`,
    prs.length && `**Pull requests**\n${fmt(prs)}`,
    stuck.length && `**Stopped**\n${fmt(stuck)}`,
    pending.length && `**Needs you**\n${pending.slice(0, 8).map((a) => `- ${clean(a.title)}: ${clean(a.why)}`).join('\n')}`,
  ].filter(Boolean)
  return { text: parts.join('\n\n'), needs: pending.length, count: notable.length }
}

/** Post the digest as a card in the Bot's chat (and, when asked, a phone push). */
export async function postDigest(ctx: Ctx, agentId: string, o: { push?: boolean; force?: boolean } = {}): Promise<boolean> {
  const agent = ctx.agents.get(agentId)
  if (!agent) return false
  const s = settingsOf(ctx, agentId)
  const d = buildDigest(ctx, agentId, o.force ? 0 : s.lastDigestAt)
  if (!d) return false
  saveSettings(ctx, { ...s, lastDigestAt: Date.now() })
  ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'assistant_text', text: d.text, streaming: false, tag: 'While you were away', plain: false, proactive: { source: 'routine', why: 'Bot computer digest' } })
  logActivity(ctx, agentId, 'digest', `Digest posted (${d.count} things, ${d.needs} waiting on you)`)
  if (o.push) await push(ctx, agentId, { title: agent.name, message: d.needs ? `${d.needs} waiting on you. ${d.count} updates while you were away.` : `${d.count} updates while you were away.`, click: `boathouse://chat/${agent.id}` }).catch(() => {})
  return true
}
