// What settles a failed reply: which later turn, whose words, and which reply of a retry. The rest is in failures.test.ts.
import assert from 'node:assert/strict'
import { HaltedError } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { kvSet } from '../../db.js'
import { ProviderError } from '../../providers/wire.js'
import { text, toolUse, waitFor } from '../../testutil.js'
import { PARTIAL_FAILED, STEP_CUT } from '../../transcript.js'
import { act, POLICY, tick } from './engine.js'
import failures from './index.js'
import { cardId, issues, turnId } from './store.js'
import { cards, failTurn, flaky, get, idle, on, openCards, overloaded, retryNow, summaryOn, t, type Block, type X } from './testkit.js'

// ---- background turns in the same chat ----

type Background = 'a worker is done' | 'a job is done' | 'they react to a message'
const BACKGROUND: Background[] = ['a worker is done', 'a job is done', 'they react to a message']
/** One background turn in the Bot's own chat, the way each kind really starts. Waits for its end. */
async function background(x: X, how: Background): Promise<void> {
  const n = x.counted.ended.length
  if (how === 'they react to a message') await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: `r${n}`, hidden: true, initiator: 'user', why: 'Owner reacted', text: '<reaction emoji="x">hi</reaction>\nIf no reply is needed, reply NO_REPLY.' })
  else x.ctx.tasks.finish(x.ctx.tasks.start(x.main, how === 'a job is done' ? 'shell' : 'subagent', `look up prices ${n}`).task.id, 'done', '4 dollars')
  await waitFor(() => x.counted.ended.length > n)
  await idle(x.ctx, x.main)
  assert.equal(x.counted.ended.at(-1), x.sid) // in the same chat
}
const CHECK = /\. Check the last reply\. Send the message again if it was not answered\.$/, AGAIN = /\. Send the message again when you are ready\.$/
/** The model runs a tool and then says nothing, also when the loop asks it once more: the history gets the loop's "(no reply)". */
const SILENT = (): Block[][] => [[toolUse('n1', 'count_it', {})], [text('NO_REPLY')], [text('NO_REPLY')]]
/** The same with an answer beside the tool call, which the owner sees in the chat. */
const BESIDE = (): Block[][] => [[text('Booked: seat 4A. I will save that to my notes.'), toolUse('b1', 'count_it', {})], [], []]
const notices = (x: X): string[] => x.ctx.tx.page(x.main, undefined, 500).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
/** Nothing after a tool, and the answer when the loop asks once more. */
const LATE = (): Block[][] => [[toolUse('l1', 'count_it', {})], [], [text('Booked: seat 4A.')]]
const QUESTION = (): Block[][] => [[toolUse('q1', 'ask_owner', { title: 'Which day?', options: [{ id: 'a', label: 'Monday' }, { id: 'b', label: 'Tuesday' }] })], []]
const failedButtons = (x: X): string[] => (cards(x).at(-1)!.body as { data: { actions: { id: string }[] } }).data.actions.map((a) => a.id)

for (const auto of [false, true]) for (const how of BACKGROUND) t(`the owner's failed message stays open when ${how} in the same chat, switch ${auto ? 'on' : 'off'}: the card, its reminders, then their next message closes it`, async (x) => {
  on(x, auto)
  const i = await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([!!i.retryAt, openCards(x).length], [auto, auto ? 0 : 1])
  x.st.fail = undefined
  x.st.script = [[text(how === 'a worker is done' ? 'The prices: 4 dollars.' : 'NO_REPLY')]]
  await background(x, how)
  const calls = x.claude.calls.length
  await tick(x.ctx, x.clock.t)
  // Nothing can run that message again now, so no retry is waited for and the card offers none.
  assert.deepEqual([get(x)!.status, get(x)!.failures, get(x)!.retryAt, openCards(x), x.pushes.length], ['open', 1, undefined, [cardId(i.id)], 1])
  assert.deepEqual(failedButtons(x), ['snooze', 'snooze-day', 'dismiss'])
  assert.match(summaryOn(x, i.id), how === 'a worker is done' ? CHECK : AGAIN) // a reply may have dealt with it; silence has not
  await tick(x.ctx, x.clock.t + POLICY.followUpMs[0]!)
  assert.deepEqual([x.pushes.length, openCards(x), x.claude.calls.length], [2, [cardId(i.id)], calls])
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'do the thing' })
  await waitFor(() => get(x)?.status === 'resolved')
  assert.deepEqual(openCards(x), [])
})

/** The owner's message fails, then a background turn on top of it. `between`: the Bot said something in the chat before that second one. */
async function bothFail(x: X, how: Background, between = false): Promise<void> {
  await failTurn(x, overloaded())
  if (between) { x.st.fail = undefined; x.st.script = [[text('The build is done.')]]; await background(x, 'a job is done'); x.st.fail = overloaded() }
  await background(x, how)
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.status, get(x)!.failures, get(x)!.asked?.messageId], ['open', 2, 'm1'])
  x.st.fail = undefined
}
/** Runs the failed turn again; the model says `reply`, or goes through these answers. */
async function again(x: X, by: 'the owner' | 'Tabs', reply: string | Block[][]): Promise<void> {
  x.st.script = typeof reply === 'string' ? [[text(reply)]] : reply
  if (by === 'Tabs') await retryNow(x)
  else assert.equal(await x.ctx.inbox.act(cardId(get(x)!.id), 'retry'), true)
  await waitFor(() => x.ctx.msgs.last(x.sid)?.role === 'assistant')
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
}

for (const how of ['a job is done', 'they react to a message'] as const) t(`the owner's message fails and so does the turn when ${how}: the owner runs it again, the model has both in front of it, and its reply closes the card for good`, async (x) => {
  await bothFail(x, how)
  await again(x, 'the owner', 'The flight is booked, seat 4A. The build is done too.')
  const seen = JSON.stringify(x.claude.calls.at(-1)!.messages.slice(-2))
  assert.ok(seen.includes('do the thing') && seen.includes(how === 'a job is done' ? 'look up prices' : 'reaction'))
  assert.deepEqual([get(x)!.status, get(x)!.retries, openCards(x)], ['resolved', 0, []])
  for (const ms of POLICY.followUpMs) { x.clock.t += ms; await tick(x.ctx, x.clock.t) }
  assert.equal(x.pushes.length, 1) // the card the owner tapped, and nothing after it
})

for (const how of BACKGROUND) t(`the owner's message fails and so does the turn when ${how}: Tabs runs it again with nobody there, so its reply does not close the card, which asks the owner to look at that reply`, async (x) => {
  on(x)
  await bothFail(x, how)
  assert.deepEqual([openCards(x), x.pushes.length], [[], 0]) // the retry is planned
  await again(x, 'Tabs', 'The prices: 4 dollars.') // not a word about their message
  assert.deepEqual([get(x)!.status, get(x)!.retries, get(x)!.retryAt, openCards(x), x.pushes.length], ['open', 1, undefined, [cardId(get(x)!.id)], 1])
  assert.deepEqual(failedButtons(x), ['snooze', 'snooze-day', 'dismiss'])
  assert.match(summaryOn(x, get(x)!.id), CHECK)
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'do the thing' })
  await waitFor(() => get(x)?.status === 'resolved')
  assert.deepEqual(openCards(x), [])
})

for (const by of ['the owner', 'Tabs'] as const) for (const [how, script, words] of [['only NO_REPLY', () => [[text('NO_REPLY')]], AGAIN], ['nothing after a tool', SILENT, CHECK]] as const) t(`the same, but the Bot has nothing to say when ${by} runs it again (${how}): the owner's message is still open`, async (x) => {
  on(x, by === 'Tabs')
  await bothFail(x, 'they react to a message')
  await again(x, by, script())
  assert.deepEqual([get(x)!.status, openCards(x)], ['open', [cardId(get(x)!.id)]])
  assert.match(summaryOn(x, get(x)!.id), words)
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'do the thing' })
  await waitFor(() => get(x)?.status === 'resolved')
})

// Sending it again is only plain advice when nothing was done: after a tool or words in any step it could do the same thing twice.
for (const by of ['the owner', 'Tabs'] as const) for (const [how, script, words] of [['an empty message', () => [[]], AGAIN], ['nothing after a tool', SILENT, CHECK], ['nothing after words beside a tool', BESIDE, CHECK]] as const) t(`only the owner's message fails, and ${by} runs it again and gets ${how}: no reply ended it, so the card stays until their next message is answered, and ${words === AGAIN ? 'asks for it again' : 'asks to look at what was done first'}`, async (x) => {
  on(x, by === 'Tabs')
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  x.st.fail = undefined
  await again(x, by, script())
  assert.deepEqual([get(x)!.status, get(x)!.failures, get(x)!.retryAt, openCards(x), failedButtons(x)], ['open', 1, undefined, [cardId(get(x)!.id)], ['snooze', 'snooze-day', 'dismiss']])
  assert.match(summaryOn(x, get(x)!.id), words)
  assert.equal(notices(x).some((n) => n.includes('ask it to summarize')), words === CHECK) // the loop's own line about the same turn
  assert.equal(x.pushes.length, 1)
  if (by === 'Tabs') assert.match(x.pushes[0]!.message, words)
  await tick(x.ctx, x.clock.t + POLICY.followUpMs[0]!)
  assert.equal(x.pushes.length, 2)
  assert.match(x.pushes[1]!.message, words)
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'do the thing' })
  await waitFor(() => get(x)?.status === 'resolved')
  assert.deepEqual(openCards(x), [])
})

for (const [by, how, script] of [['the owner', 'answers when it is asked once more', LATE], ['Tabs', 'answers when it is asked once more', LATE], ['Tabs', 'puts a question to the owner on a card', QUESTION], ['Tabs', 'says NO_REPLY on purpose', () => [[text('NO_REPLY')]]]] as const) t(`only the owner's message fails, ${by} runs it again and the Bot ${how}: the card is done`, async (x) => {
  on(x, by === 'Tabs')
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  x.st.fail = undefined
  await again(x, by, script())
  assert.deepEqual([x.st.script.length, get(x)!.status, openCards(x)], [0, 'resolved', []])
})

for (const [how, script] of Object.entries({ 'answers when it is asked once more': LATE, 'puts a question to them on a card': QUESTION })) t(`both failed, the owner taps Try again and the Bot ${how}: the card is done`, async (x) => {
  await bothFail(x, 'they react to a message')
  await again(x, 'the owner', script())
  assert.deepEqual([x.st.script.length, get(x)!.status, openCards(x)], [0, 'resolved', []])
})

for (const [how, script, words] of [['has nothing to say', () => [[text('NO_REPLY')]], AGAIN], ['runs a tool and says nothing', SILENT, CHECK], ['runs a tool and answers when it is asked once more', LATE, CHECK], ['asks the owner something on a card', QUESTION, CHECK]] as const) t(`the owner's message fails and the next background turn ${how}: the card says to look at that first only when the Bot said or did something`, async (x) => {
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  x.st.fail = undefined
  x.st.script = script()
  await background(x, 'they react to a message')
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([x.st.script.length, get(x)!.status, openCards(x)], [0, 'open', [cardId(get(x)!.id)]])
  assert.match(summaryOn(x, get(x)!.id), words)
})

/** The owner taps Try again and cuts that reply with Send now, after `seen` of it. What the model says then. */
async function cutAgain(x: X, seen: string, then: Block[]): Promise<void> {
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  x.st.fail = undefined
  const stream = x.claude.stream.bind(x.claude)
  let n = 0
  x.claude.stream = async (req, h) => {
    if (++n > 1) return stream(req, h)
    if (seen) { h.start('text'); h.delta('text', seen) }
    return new Promise((_ok, no) => req.signal!.addEventListener('abort', () => no(new Error('aborted'))))
  }
  x.st.script = [then]
  await act(x.ctx, get(x)!.id, 'retry')
  await waitFor(() => n === 1)
  assert.equal((await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'a window seat', now: true })).mode, 'steered')
  await waitFor(() => n === 2)
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
  assert.ok(JSON.stringify(x.ctx.msgs.load(x.sid)).includes(STEP_CUT))
}

for (const [seen, words] of [['', AGAIN], ['Looking at the', CHECK]] as const) t(`the owner cuts the reply of Try again with Send now ${seen ? 'part way' : 'before its first word'} and the Bot then comes back with nothing: the loop's note about the cut is no answer, so the card stays`, async (x) => {
  await cutAgain(x, seen, [])
  assert.deepEqual([get(x)!.status, openCards(x)], ['open', [cardId(get(x)!.id)]])
  assert.match(summaryOn(x, get(x)!.id), words)
})

for (const seen of ['', 'Looking at the']) t(`the same${seen ? ', part way' : ''}, and the Bot answers what they sent: the card is done`, async (x) => {
  await cutAgain(x, seen, [text('Booked, a window seat.')])
  assert.deepEqual([get(x)!.status, openCards(x)], ['resolved', []])
})

type Step = Block[] | { drops: string; /** A tool call had begun, so the loop does not go on after the drop. */ tool?: true }
/** What the model does call by call: an answer, or a connection that drops after some words. The last one repeats when it is a drop. */
function script(x: X, steps: Step[]): void {
  x.st.fail = undefined
  const left = [...steps]
  x.claude.stream = async (req, h) => {
    const s = left.length > 1 ? left.shift()! : left[0]!
    if (Array.isArray(s)) { x.claude.calls.push(req); const one = flaky(); one.st.script = [s]; return one.claude.stream(req, h) }
    x.claude.calls.push(req)
    if (s.drops) { h.start('text'); h.delta('text', s.drops) }
    if (s.tool) h.tool?.('count_it')
    throw overloaded()
  }
}
const TOOL = (): Block[] => [toolUse('w1', 'count_it', {})]
const BOOKED = 'Booked: seat 4A. I will save that to my notes.'
/** Try again, or Tabs' own retry, up to the end of that run and one pass. */
async function rerun(x: X, by: 'the owner' | 'Tabs'): Promise<void> {
  const n = x.claude.calls.length
  if (by === 'Tabs') await retryNow(x)
  else await act(x.ctx, get(x)!.id, 'retry')
  await waitFor(() => x.claude.calls.length > n)
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
}

for (const by of ['the owner', 'Tabs'] as const) t(`${by} runs the failed message again, the connection drops after the first words and going on brings nothing: half a sentence is no answer, so the card stays`, async (x) => {
  on(x, by === 'Tabs')
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  script(x, [{ drops: 'Looking at the' }, []])
  await rerun(x, by)
  assert.ok(JSON.stringify(x.ctx.msgs.load(x.sid)).includes(PARTIAL_FAILED))
  assert.deepEqual([get(x)!.status, openCards(x), x.pushes.length], ['open', [cardId(get(x)!.id)], 1])
  assert.match(summaryOn(x, get(x)!.id), CHECK)
})

t('the same, and the Bot finishes the sentence: the card is done', async (x) => {
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  script(x, [{ drops: 'Looking at the' }, [text(' seats: 4A is booked.')]])
  await rerun(x, 'the owner')
  assert.deepEqual([get(x)!.status, openCards(x)], ['resolved', []])
})

// Work done in a turn that then failed counts too: the owner would otherwise be told to ask for it again.
t('the first turn ran a tool and wrote words before the connection dropped: the first card and its push say to check first', async (x) => {
  script(x, [TOOL(), { drops: BOOKED, tool: true }])
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm1', text: 'book the flight' })
  await waitFor(() => !!get(x))
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.failures, failedButtons(x).includes('retry'), x.pushes.length], [1, false, 1])
  assert.match(summaryOn(x, get(x)!.id), CHECK)
  assert.match(x.pushes[0]!.message, CHECK)
})

for (const by of ['the owner', 'Tabs'] as const) t(`${by} runs it again, a tool runs and the next model call fails: after a silent background turn the card says to check first`, async (x) => {
  on(x, by === 'Tabs')
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  script(x, [[text(BOOKED), ...TOOL()], { drops: '' }])
  await rerun(x, by)
  assert.equal(get(x)!.failures, 2)
  script(x, [[text('NO_REPLY')]])
  await background(x, 'they react to a message')
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.status, openCards(x), failedButtons(x)], ['open', [cardId(get(x)!.id)], ['snooze', 'snooze-day', 'dismiss']])
  assert.match(summaryOn(x, get(x)!.id), CHECK)
})

t('the message was picked up after a restart, a tool ran and the connection dropped: the card says to check first', async (x) => {
  x.ctx.tx.add(x.main, x.sid, { kind: 'user_message', text: 'book the flight', initiator: 'user' }, undefined, 'm1')
  x.ctx.msgs.append(x.sid, { role: 'user', content: [{ type: 'text', text: '<msg id="m1"/>' }, { type: 'text', text: 'book the flight' }] })
  kvSet(x.ctx.db, `inflight:${x.main}`, JSON.stringify({ session: x.sid, source: 'user' })) // the app went down in the middle of the turn
  script(x, [TOOL(), { drops: BOOKED, tool: true }])
  x.ctx.loop.resume()
  await waitFor(() => !!get(x))
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
  assert.equal(get(x)!.asked?.messageId, undefined)
  assert.match(summaryOn(x, get(x)!.id), CHECK)
})

for (const by of ['the owner', 'Tabs'] as const) for (const then of ['', 'NO_REPLY']) t(`${by} runs it again, the Bot puts a question to them on a card, and the connection drops after that (${then || 'nothing'} follows): the question is the reply, so the card is done`, async (x) => {
  on(x, by === 'Tabs')
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  script(x, [QUESTION()[0]!, { drops: 'I will' }, then ? [text(then)] : []])
  await rerun(x, by)
  assert.deepEqual([get(x)!.status, openCards(x)], ['resolved', []])
})

const reactionsOf = (x: X, id: string): string[] => { const b = x.ctx.tx.get(id)!.body; return b.kind === 'user_message' ? (b.reactions ?? []).map((r) => `${r.by} ${r.emoji}`) : [] }
for (const by of ['the owner', 'Tabs'] as const) t(`${by} runs a failed "thanks" again and the Bot only reacts to it: that is the reply, so the card is done, and no word is written`, async (x) => {
  on(x, by === 'Tabs')
  await failTurn(x, overloaded(), 'm1', 'thanks')
  await tick(x.ctx, x.clock.t)
  script(x, [[toolUse('r1', 'react', { emoji: '👍' })], [text('One round too many.')]])
  await rerun(x, by)
  assert.deepEqual([get(x)!.status, openCards(x), reactionsOf(x, 'm1')], ['resolved', [], ['bot 👍']])
  assert.ok(!x.ctx.tx.page(x.main, undefined, 500).some((e) => e.body.kind === 'assistant_text' && e.body.text.trim()))
})
t('a reaction to an older message beside the answer, then nothing: silence is right after it (`quietAfter`), so the message counts as answered', async (x) => {
  await failTurn(x, overloaded(), 'm1', 'what is next?')
  await tick(x.ctx, x.clock.t)
  x.ctx.tx.add(x.main, x.sid, { kind: 'user_message', text: 'cool', initiator: 'user' }, undefined, 'older')
  script(x, [[text('The build is next.'), toolUse('r1', 'react', { emoji: '👍', message_id: 'older' })], []])
  await rerun(x, 'the owner')
  assert.deepEqual([get(x)!.status, openCards(x), reactionsOf(x, 'older')], ['resolved', [], ['bot 👍']])
})

// ---- a server that is stopping ----

t('a server that is stopping runs nothing again: the owner\'s tap is refused and its card stays, and Tabs\' own retry waits for the next start', async (x) => {
  const i = await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  x.st.fail = undefined
  const n = x.claude.calls.length, before = get(x)!
  x.ctx.boot.quiet = true
  await assert.rejects(act(x.ctx, i.id, 'retry'), (e: { status?: number }) => e.status === 503)
  await assert.rejects(x.ctx.inbox.act(cardId(i.id), 'retry'), /Tabs is restarting/)
  const card = cards(x).at(-1)!.body as { state: string; note?: string }
  assert.deepEqual([card.state, card.note], ['active', undefined]) // those words would still stand there after the restart
  assert.equal(x.ctx.loop.retryUnanswered({ agentId: x.main, sessionId: x.sid, source: 'user', history: before.history! }), undefined)
  on(x)
  issues(x.ctx).put({ ...before, noAuto: undefined, retryAt: x.clock.t })
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([x.claude.calls.length, get(x)!.status, get(x)!.retryAt, openCards(x)], [n, 'open', x.clock.t, [cardId(i.id)]])
  x.ctx.boot.quiet = false
  await tick(x.ctx, x.clock.t)
  await waitFor(() => get(x)?.status === 'resolved')
})

t('the Bot had already gone on to something else when the second turn failed: Tabs\' own retry leaves the card to the owner, who is told to look at the reply first', async (x) => {
  await bothFail(x, 'a worker is done', true)
  on(x)
  issues(x.ctx).put({ ...get(x)!, noAuto: undefined, retryAt: x.clock.t }) // the first message's retry was dropped by the turn in between
  await again(x, 'Tabs', 'The prices: 4 dollars.')
  assert.deepEqual([get(x)!.status, openCards(x), failedButtons(x)], ['open', [cardId(get(x)!.id)], ['snooze', 'snooze-day', 'dismiss']])
  assert.match(summaryOn(x, get(x)!.id), CHECK)
  await background(x, 'a job is done')
  await tick(x.ctx, x.clock.t)
  assert.equal(get(x)!.status, 'open')
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'do the thing' })
  await waitFor(() => get(x)?.status === 'resolved')
})

t('the same, and the owner taps Try again: they see the reply, so the card is done', async (x) => {
  await bothFail(x, 'a worker is done', true)
  await again(x, 'the owner', 'The prices: 4 dollars.')
  assert.deepEqual([get(x)!.status, openCards(x)], ['resolved', []])
})

/** Both failed (or, with `both` off, only the owner's message) and the owner taps Try again. A job ends while that run is going, so its turn follows in the same run. `first` is what the run-again says; `then` what the job's turn says, or its error. */
async function againThenJob(x: X, first: string, then: string | Error, both = true): Promise<void> {
  if (both) await bothFail(x, 'they react to a message')
  else { await failTurn(x, overloaded()); x.st.fail = undefined }
  const stream = x.claude.stream.bind(x.claude)
  let go: (() => void) | undefined, n = 0
  x.claude.stream = async (req, h) => { if (++n === 1) await new Promise<void>((ok) => { go = ok }); else if (then instanceof Error) throw then; return stream(req, h) }
  x.st.script = [[text(first)], ...(then instanceof Error ? [] : [[text(then)]])]
  await act(x.ctx, get(x)!.id, 'retry')
  await waitFor(() => !!go)
  x.ctx.tasks.finish(x.ctx.tasks.start(x.main, 'shell', 'build').task.id, 'done', 'ok') // waits behind the run
  go!()
  await waitFor(() => n === 2)
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
  x.claude.stream = stream
}

for (const both of [true, false]) t(`Try again has nothing to say and a job's turn right after it does${both ? '' : ' (only the owner\'s message had failed)'}: the owner's message is still open`, async (x) => {
  await againThenJob(x, both ? 'NO_REPLY' : '', 'The build is done.', both)
  assert.deepEqual([get(x)!.status, openCards(x)], ['open', [cardId(get(x)!.id)]])
  assert.match(summaryOn(x, get(x)!.id), CHECK)
})

t('Try again gets a reply and a job\'s turn right after it is silent: the reply counts, so the card is done', async (x) => {
  await againThenJob(x, 'Booked: seat 4A.', 'NO_REPLY')
  assert.deepEqual([get(x)!.status, openCards(x)], ['resolved', []])
})

for (const both of [true, false]) t(`Try again has nothing to say and a job's turn right after it fails${both ? '' : ' (only the owner\'s message had failed)'}: the owner's message is still what is open, and only their next one closes it`, async (x) => {
  await againThenJob(x, both ? 'NO_REPLY' : '', new ProviderError('fake', 401, 'bad key'), both)
  assert.deepEqual([get(x)!.status, get(x)!.cause, get(x)!.asked?.messageId], ['open', 'auth', 'm1'])
  await background(x, 'a job is done')
  assert.equal(get(x)!.status, 'open')
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'do the thing' })
  await waitFor(() => get(x)?.status === 'resolved')
})

t('the first turn after a failed message was silent and a later one was not: the card and its reminders then ask to look at that reply first, without another push', async (x) => {
  const i = await failTurn(x, overloaded())
  x.st.fail = undefined
  x.st.script = [[text('NO_REPLY')], [text('The price is 4 dollars. The build is done too.')]]
  await background(x, 'a job is done')
  await tick(x.ctx, x.clock.t)
  assert.match(summaryOn(x, i.id), AGAIN)
  await background(x, 'a job is done')
  await tick(x.ctx, x.clock.t + 15_000)
  assert.match(summaryOn(x, i.id), CHECK)
  assert.deepEqual([cards(x).length, openCards(x), x.pushes.length], [1, [cardId(i.id)], 1])
  await tick(x.ctx, x.clock.t + POLICY.followUpMs[0]!)
  assert.equal(x.pushes.length, 2)
  assert.match(x.pushes[1]!.message, CHECK)
})

t('a card the owner snoozed stays away when the Bot says something in the chat meanwhile, and comes back at its time with the new words', async (x) => {
  const i = await failTurn(x, overloaded())
  x.st.fail = undefined
  x.st.script = [[text('NO_REPLY')], [text('The price is 4 dollars.')]]
  await background(x, 'a job is done')
  await tick(x.ctx, x.clock.t)
  assert.equal(await x.ctx.inbox.act(cardId(i.id), 'snooze-day'), true)
  await background(x, 'a job is done')
  await tick(x.ctx, x.clock.t + 15_000)
  assert.deepEqual([get(x)!.replied, openCards(x), x.pushes.length], [true, [], 1])
  await tick(x.ctx, x.clock.t + POLICY.snoozeMs['snooze-day']!)
  assert.deepEqual([openCards(x), x.pushes.length], [[cardId(i.id)], 2])
  assert.match(summaryOn(x, i.id), CHECK)
})

t('the Bot said something since the owner\'s message failed, but a retry is still planned: no card before Tabs is done with it', async (x) => {
  on(x)
  await bothFail(x, 'a worker is done', true)
  assert.deepEqual([get(x)!.replied, get(x)!.retryAt !== undefined, cards(x).length, x.pushes.length], [true, true, 0, 0])
})

t('a parallel request that failed is not in front of the model when the owner runs a failed background turn again: that reply does not close its card', async (x) => {
  await besideLongTurn(x, 'before')
  const { claude, st } = flaky() // the chat's own turns from here on
  x.claude.stream = claude.stream
  st.fail = overloaded()
  await background(x, 'a job is done')
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.failures, get(x)!.asked?.messageId, failedButtons(x)[0]], [2, 'p1', 'retry'])
  st.fail = undefined
  st.script = [[text('The build is done.')]]
  await act(x.ctx, get(x)!.id, 'retry')
  await waitFor(() => JSON.stringify(x.ctx.msgs.last(x.sid)).includes('The build is done.'))
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.status, openCards(x), failedButtons(x)], ['open', [cardId(get(x)!.id)], ['snooze', 'snooze-day', 'dismiss']])
  assert.match(summaryOn(x, get(x)!.id), AGAIN)
})

t('Try again that fails brings no automatic retries back once they were dropped: only a new message does', async (x) => {
  on(x)
  const i = await failTurn(x, overloaded())
  x.ctx.settings.setHalted(true); failures.halt!(x.ctx); await tick(x.ctx, x.clock.t); x.ctx.settings.setHalted(false)
  await act(x.ctx, i.id, 'retry')
  await waitFor(() => get(x)!.failures === 2)
  await idle(x.ctx, x.main)
  assert.deepEqual([get(x)!.status, get(x)!.noAuto, get(x)!.retryAt, get(x)!.asked?.messageId], ['open', true, undefined, 'm1'])
})

// ---- a Bot invited into the chat ----

/** The owner's message in Ann's chat tags Ben, whose reply always fails. `down`: Ann's fails too. */
async function tagBen(x: X, down: boolean): Promise<{ id: string; errors: () => string[] }> {
  const [ann, ben] = ['Ann', 'Ben'].map((name) => x.ctx.agents.create({ name, instructions: name })) as [ReturnType<Ctx['agents']['create']>, ReturnType<Ctx['agents']['create']>]
  const stream = x.claude.stream.bind(x.claude)
  x.claude.stream = async (req, h) => { if (req.agentId === ben.id) throw overloaded(); return stream(req, h) }
  x.st.fail = down ? overloaded() : undefined
  x.st.script = [[text('The invoice is sent.')]]
  const errors = () => x.ctx.tx.page(ann.id).filter((e) => e.body.kind === 'error').map((e) => x.ctx.agents.get(e.authorAgentId ?? ann.id)!.name)
  await x.ctx.loop.sendPrompt({ agentId: ann.id, messageId: 'm1', text: 'send the invoice, @Ben check the numbers', mentions: [{ type: 'mention', id: ben.id, name: 'Ben' }] })
  await waitFor(() => errors().includes('Ben'))
  await x.ctx.loop.idle(ann.id)
  await tick(x.ctx, x.clock.t)
  x.st.fail = undefined
  return { id: turnId(ann.id, ann.currentSessionId), errors }
}

t('a Bot invited into the chat fails after the chat\'s own Bot answered: its error line is all, never a card that says the answered message failed', async (x) => {
  const { id, errors } = await tagBen(x, false)
  assert.deepEqual([errors(), get(x, id), x.pushes], [['Ben'], undefined, []])
})

for (const auto of [false, true]) t(`both the chat's own Bot and an invited one fail, switch ${auto ? 'on' : 'off'}: the invited one changes nothing about the other's failure, which can still be run again`, async (x) => {
  on(x, auto)
  const { id, errors } = await tagBen(x, true)
  const i = get(x, id)!
  assert.deepEqual([errors(), i.failures, i.own, i.asked?.messageId, i.retryAt !== undefined, x.pushes.length], [['Ann', 'Ben'], 1, true, 'm1', auto, auto ? 0 : 1])
  if (auto) await tick(x.ctx, i.retryAt)
  else await act(x.ctx, id, 'retry')
  await waitFor(() => get(x, id)!.status === 'resolved')
  assert.equal(JSON.stringify(x.ctx.msgs.last(i.sessionId!)).includes('The invoice is sent.'), true)
})

for (const why of ['a job\'s turn ran after it', 'Stop all was used and lifted'] as const) t(`a new message gets its own automatic retries, also when those of an older failed one were dropped (${why})`, async (x) => {
  on(x)
  await failTurn(x, overloaded())
  if (why === 'Stop all was used and lifted') { x.ctx.settings.setHalted(true); failures.halt!(x.ctx); await tick(x.ctx, x.clock.t); x.ctx.settings.setHalted(false) }
  else { x.st.fail = undefined; await background(x, 'a job is done'); await tick(x.ctx, x.clock.t) }
  assert.deepEqual([get(x)!.status, get(x)!.noAuto, get(x)!.retryAt], ['open', true, undefined])
  // A background turn that fails now is no word from the owner: nothing comes back because of it.
  x.st.fail = overloaded()
  await background(x, 'a job is done')
  assert.deepEqual([get(x)!.failures, get(x)!.noAuto, get(x)!.retryAt], [2, true, undefined])
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'what is on my calendar?' })
  await waitFor(() => get(x)!.failures === 3)
  await idle(x.ctx, x.main)
  assert.deepEqual([get(x)!.noAuto, get(x)!.retryAt], [undefined, x.clock.t + POLICY.turnRetryMs[0]!])
  x.st.fail = undefined
  await retryNow(x)
  await waitFor(() => get(x)?.status === 'resolved')
  assert.equal(get(x)!.retries, 1)
})

/** The owner's next message (m2) reached the model's history and the app went down before the answer. */
function cutOff(x: X): void {
  x.ctx.tx.add(x.main, x.sid, { kind: 'user_message', text: 'try again please', initiator: 'user' }, undefined, 'm2')
  x.ctx.msgs.append(x.sid, { role: 'user', content: [{ type: 'text', text: '<msg id="m2"/>' }, { type: 'text', text: 'try again please' }] })
}

for (const first of ['their message', 'a background turn'] as const) t(`${first} failed, the owner writes again and the app restarts during that turn: the answer picked up after it closes the card`, async (x) => {
  if (first === 'their message') await failTurn(x, overloaded())
  else { x.st.fail = overloaded(); await background(x, 'a job is done') }
  await tick(x.ctx, x.clock.t)
  assert.equal(openCards(x).length, 1)
  cutOff(x)
  kvSet(x.ctx.db, `inflight:${x.main}`, JSON.stringify({ session: x.sid, source: 'user' }))
  x.st.fail = undefined
  x.st.script = [[toolUse('c1', 'count_it', {})], [], [text('Booked: seat 4A.')]] // nothing at first: the loop asks once more
  const ended = x.counted.ended.length
  x.ctx.loop.resume()
  await waitFor(() => JSON.stringify(x.ctx.msgs.last(x.sid)).includes('seat 4A'))
  await idle(x.ctx, x.main)
  assert.equal(x.counted.ended.length, ended) // no plugin hears of such a turn's end
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.status, openCards(x)], ['resolved', []])
  await tick(x.ctx, x.clock.t + POLICY.followUpMs[0]!)
  assert.equal(x.pushes.length, 1)
})

for (const [which, said] of [['their next message', ''], ['the failed message itself', ''], ['the failed message itself', 'Booked: seat 4A.']] as const) t(`the app restarts during the turn on ${which}, and what picks it up ${said ? 'answers: the card is done' : 'comes back with nothing: the card stays'}`, async (x) => {
  await failTurn(x, overloaded())
  await tick(x.ctx, x.clock.t)
  if (which === 'their next message') cutOff(x)
  kvSet(x.ctx.db, `inflight:${x.main}`, JSON.stringify({ session: x.sid, source: 'user' }))
  x.st.fail = undefined
  x.st.script = [said ? [text(said)] : []]
  x.ctx.loop.resume()
  await waitFor(() => x.ctx.msgs.last(x.sid)?.role === 'assistant')
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.status, openCards(x)], said ? ['resolved', []] : ['open', [cardId(get(x)!.id)]])
  if (!said) assert.match(summaryOn(x, get(x)!.id), AGAIN)
})

t('a later message that was cut off by a restart and never picked up settles nothing, though the Bot said something else after it', async (x) => {
  await failTurn(x, overloaded())
  cutOff(x)
  x.st.fail = undefined
  x.st.script = [[text('The build is done.')]]
  await background(x, 'a job is done')
  await tick(x.ctx, x.clock.t)
  assert.deepEqual([get(x)!.status, openCards(x)], ['open', [cardId(get(x)!.id)]])
})

t('a background turn that fails right after the retry that answered the owner\'s message is a failure of its own: the next good turn closes it', async (x) => {
  await failTurn(x, overloaded())
  x.st.fail = undefined
  const stream = x.claude.stream.bind(x.claude)
  let go: (() => void) | undefined, n = 0
  x.claude.stream = async (req, h) => { if (++n === 1) await new Promise<void>((ok) => { go = ok }); else if (n === 2) throw new ProviderError('fake', 401, 'bad key'); return stream(req, h) }
  await act(x.ctx, get(x)!.id, 'retry')
  await waitFor(() => !!go)
  x.ctx.tasks.finish(x.ctx.tasks.start(x.main, 'shell', 'build').task.id, 'done', 'ok') // waits behind the retry
  go!()
  await waitFor(() => n === 2)
  await idle(x.ctx, x.main)
  assert.deepEqual([get(x)!.status, get(x)!.source, get(x)!.cause], ['open', 'task', 'auth'])
  await background(x, 'a job is done')
  assert.equal(get(x)!.status, 'resolved')
})

t('Stop all ends a background turn: the owner\'s message that failed before it stays open', async (x) => {
  const i = await failTurn(x, overloaded())
  x.ctx.settings.setHalted(true)
  x.st.fail = new HaltedError('Tabs is stopped.') // as the real model client answers then
  await background(x, 'a job is done')
  assert.deepEqual([get(x)!.status, get(x)!.failures], ['open', 1])
  await tick(x.ctx, x.clock.t)
  assert.deepEqual(openCards(x), [cardId(i.id)])
})

t('words a plugin sends for the owner do not settle a message they typed, but settle such words', async (x) => {
  const press = async (messageId: string): Promise<void> => {
    const n = x.counted.ended.length
    await x.ctx.loop.sendPrompt({ agentId: x.main, messageId, text: 'Refresh the weather', initiator: 'user', scripted: true, queue: true })
    await waitFor(() => x.counted.ended.length > n)
    await idle(x.ctx, x.main)
  }
  await failTurn(x, overloaded())
  x.st.fail = undefined
  await press('w1')
  assert.equal(get(x)!.status, 'open')
  await act(x.ctx, get(x)!.id, 'dismiss')
  x.st.fail = overloaded()
  await press('w2')
  assert.equal(get(x)!.status, 'open')
  x.st.fail = undefined
  await press('w3')
  assert.equal(get(x)!.status, 'resolved')
})

/** A long turn (m1) with a parallel request (p1) beside it that fails; the owner types m2 into the long turn before or after that. */
async function besideLongTurn(x: X, typed: 'before' | 'after'): Promise<void> {
  const go: Record<string, () => void> = {}, may = Object.fromEntries(['main', 'side'].map((k) => [k, new Promise<void>((ok) => { go[k] = ok })]))
  const stream = x.claude.stream.bind(x.claude)
  let n = 0
  x.claude.stream = async (req, h) => { n++; const which = req.sessionId === x.sid ? 'main' : 'side'; await may[which]; if (which === 'side') throw new ProviderError('fake', 401, 'bad key'); return stream(req, h) }
  const say = () => x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: typed === 'after' ? 'what time is it?' : 'and add tests' })
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm1', text: 'long work' })
  await waitFor(() => n === 1)
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'p1', text: 'what time is it', parallel: true })
  await waitFor(() => n === 2)
  if (typed === 'before') assert.equal((await say()).mode, 'steered')
  go.side!()
  await waitFor(() => !!get(x))
  if (typed === 'after') assert.equal((await say()).mode, 'steered')
  go.main!()
  await waitFor(() => x.counted.ended.includes(x.sid))
  await idle(x.ctx, x.main)
  await tick(x.ctx, x.clock.t)
}

t('a parallel request that failed is settled by the turn that read what the owner typed after it: no card and no push', async (x) => {
  await besideLongTurn(x, 'after')
  assert.deepEqual([get(x)!.status, openCards(x), x.pushes], ['resolved', [], []])
})

t('a parallel request that failed is not settled by words the owner typed before that', async (x) => {
  await besideLongTurn(x, 'before')
  assert.deepEqual([get(x)!.status, openCards(x), x.pushes.length], ['open', [cardId(get(x)!.id)], 1])
})

t('words typed into a turn that then fails run as the next turn, which has the failed message in front of it: that settles it', async (x) => {
  const stream = x.claude.stream.bind(x.claude)
  let go: (() => void) | undefined, n = 0
  x.claude.stream = async (req, h) => { if (++n === 1) { await new Promise<void>((ok) => { go = ok }); throw new ProviderError('fake', 401, 'bad key') } return stream(req, h) }
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm1', text: 'book the flight' })
  await waitFor(() => !!go)
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId: 'm2', text: 'a window seat' })
  go!()
  await waitFor(() => get(x)?.status === 'resolved')
  assert.equal(get(x)!.failures, 1)
})
