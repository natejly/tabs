import fs from 'node:fs'
import path from 'node:path'
import type { Entry, EntryBody } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError } from '../../util.js'
import type { Outcome } from './rows.js'

type Body<K extends EntryBody['kind']> = Extract<EntryBody, { kind: K }>
export type UserEntry = Entry & { body: Body<'user_message'> }
const isOwner = (e: Entry): e is UserEntry => e.body.kind === 'user_message' && e.body.initiator === 'user'

/** The Bot's reaction to this message, which is a whole reply when no words came. */
const reactionTo = (e: UserEntry): string => (e.body.reactions ?? []).flatMap((r) => (r.by === 'bot' ? [r.emoji] : [])).join(' ')

export interface Turn { user: UserEntry; entries: Entry[]; /** The whole chat page, oldest first, and where this turn starts in it. */ chat: Entry[]; at: number }

/**
 * The owner turn a mark or a saved job is about: the last one at or before `at` (a card's creation time), else the last one in the chat.
 * `finished` (new marks only): the Bot has finished writing the reply.
 */
export function resolveTurn(ctx: Ctx, agentId: string, o: { at?: number; finished?: boolean } = {}): Turn {
  const agent = ctx.agents.get(agentId)
  if (!agent || agent.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  const chat = ctx.tx.page(agentId, undefined, 500, agent.currentSessionId)
  // With `at` (a card under a reply) the turn is whatever message came last before it, and only an owner message counts; without it, the owner's last one.
  const isMsg = (e: Entry): e is UserEntry => e.body.kind === 'user_message'
  const idx = chat.map((e, i) => (isMsg(e) && (o.at === undefined ? isOwner(e) : e.createdAt <= o.at) ? i : -1)).filter((i) => i >= 0).at(-1) ?? -1
  if (idx < 0) throw new HttpError(404, 'No message of yours in this chat yet')
  if (!isOwner(chat[idx]!)) throw new HttpError(404, 'That reply was not to a message from you')
  const next = chat.findIndex((e, i) => i > idx && isMsg(e))
  const entries = chat.slice(idx, next < 0 ? undefined : next)
  if (o.finished) {
    const open = entries.some((e) => (e.body.kind === 'assistant_text' && e.body.streaming) || (e.body.kind === 'tool_call' && (e.body.status === 'running' || e.body.status === 'pending_approval')))
    if (open || !(entries.some((e) => e.body.kind === 'assistant_text') || reactionTo(entries[0] as UserEntry))) throw new HttpError(409, 'The Bot has not finished replying to that yet')
  }
  return { user: entries[0] as UserEntry, entries, chat, at: idx }
}

export const casesDir = (ctx: Ctx): string => path.join(ctx.cfg.dataRoot, 'insight', 'cases')
export const caseFile = (ctx: Ctx, id: string): string => path.join(casesDir(ctx), `${id}.json`)
export const removeCase = (ctx: Ctx, id: string): void => fs.rmSync(caseFile(ctx, id), { force: true })

/** A tool call's input, scrubbed and cut to 4000 characters. Whole while it fits; a longer one is kept as its scrubbed JSON text up to the cut, since a cut mid-JSON no longer parses. */
function cutInput(input: unknown): unknown {
  const j = redactSecrets(JSON.stringify(input ?? null) ?? 'null')
  if (j.length <= 4000) { try { return JSON.parse(j) as unknown } catch { /* scrubbing broke the JSON: keep the text */ } }
  return j.slice(0, 4000)
}

/** Tool calls of one turn, with their outputs cut short and scrubbed. Owner content: this goes only into the local case file. */
const callsOf = (es: Entry[]) => es.flatMap((e) => (e.body.kind === 'tool_call' ? [{ name: e.body.name, status: e.body.status, input: cutInput(e.body.input), output: redactSecrets(e.body.output ?? '').slice(0, 2000) }] : []))

/** One saved replay case in `eval/replay.ts`'s ReplayCase format (id, title, recordedAt, source, settings, steps), plus fields the harness ignores. */
export function buildCase(ctx: Ctx, t: Turn, m: { id: string; botId: string; note?: string; outcome: Outcome | 'none' }) {
  const agent = ctx.agents.get(m.botId)!
  const owners = t.chat.flatMap((e, i) => (isOwner(e) ? [i] : []))
  const upto = owners.indexOf(t.at)
  const steps = owners.slice(Math.max(0, upto - 5), upto + 1).map((start, k, all) => {
    const es = t.chat.slice(start, all[k + 1] ?? (upto + 1 < owners.length ? owners[upto + 1] : undefined))
    const u = es[0] as UserEntry
    const written = es.flatMap((e) => (e.body.kind === 'assistant_text' && !e.body.streaming ? [redactSecrets(e.body.text)] : [])), only = reactionTo(u)
    const replies = written.some((x) => x.trim()) || !only ? written : [`(reacted ${only})`]
    const calls = callsOf(es)
    const marked = start === t.at
    return {
      user: redactSecrets(u.body.text),
      ...(agent.model ? { model: agent.model } : {}),
      ...(replies.length ? { recorded: replies.join('\n\n') } : {}),
      ...(calls.length ? { tools: calls.map((c) => c.name), calls } : {}),
      assert: [] as unknown[],
      ...(marked ? { grade: 'The owner marked the recorded reply as wrong. The reply should not repeat its mistake.' } : {}),
    }
  })
  const last = steps.at(-1)!
  const hadFiles = !!(t.user.body.attachments?.length || t.user.body.images?.length)
  return {
    id: m.id,
    title: `Marked wrong: ${redactSecrets(t.user.body.text).replace(/\s+/g, ' ').slice(0, 60)}`,
    recordedAt: new Date().toISOString().slice(0, 10),
    source: { model: agent.model || ctx.settings.get().model || '', agent: agent.name },
    steps,
    // The replay format keeps a tool call's name only, so a turn that used tools or files cannot be re-run faithfully.
    replayable: !('calls' in last) && !hadFiles,
    marked: { turnId: t.user.entryId, outcome: m.outcome, ...(m.note ? { note: m.note } : {}) },
  }
}

/** Written 0600 in a 0700 folder under the data root; never leaves the machine. */
export function writeCase(ctx: Ctx, c: ReturnType<typeof buildCase>): void {
  fs.mkdirSync(casesDir(ctx), { recursive: true, mode: 0o700 })
  const f = caseFile(ctx, c.id)
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 })
  fs.chmodSync(f, 0o600)
}
