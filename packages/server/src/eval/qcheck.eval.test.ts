/**
 * Question-check eval: regex alone vs regex + local veto vs the full 'local' mode vs regex + Background-model veto, on ~80 hand-written, transcript-like lines.
 * Opt in (needs a llama-server that runs EmbeddingGemma 2, see rag.ts for BOATHOUSE_LLAMA_SERVER):
 *   BOATHOUSE_EVAL_QCHECK=1 npx tsx --test src/eval/qcheck.eval.test.ts
 * The Background-model row runs only when a key resolves (ANTHROPIC_API_KEY in the env, or in the repo parent .env). The set is small and hand-written: thresholds tuned on it are a guess.
 */
import { looksLikeQuestion } from '@boathouse/protocol'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createClaude } from '../claude.js'
import { predicate } from '../decisions.js'
import { CATCH, VETO, classify } from '../plugins/meetings/qcheck.js'
import { embedServer, llamaPath } from '../plugins/retrieval/llama.js'
import { makeCtx } from '../testutil.js'

// [is a question to the listener, line, previous line (the overlay sends it along)]
type L = [boolean, string, string?]
const SET: L[] = [
  // direct questions
  [true, 'what time does the launch review start'], [true, 'can you walk us through the numbers?'], [true, 'did we ever hear back from legal'], [true, 'how much is the pro plan'],
  [true, "who's handling the customer escalation"], [true, 'when is the contract due'], [true, 'where are we on the migration'], [true, 'which vendor did you pick'],
  [true, 'why was the invoice rejected'], [true, 'should we push the release to monday'], [true, 'could you send me the deck after this'], [true, 'remind me who signed off on the budget'],
  [true, 'any update on the security audit'], [true, 'what about the mobile roadmap'], [true, 'do we have a date for the beta'],
  // indirect asks
  [true, 'I would like to hear where you landed on the headcount'], [true, 'talk me through how the pipeline handles retries'], [true, 'give me a quick update on the onboarding work'],
  [true, 'tell me a bit about the team you manage'], [true, "curious how you're thinking about the pricing change"], [true, 'I was wondering if you could take a look at the proposal'],
  [true, 'maybe you can explain why latency spiked'], [true, "let's hear your thoughts on the new design"], [true, 'I need you to confirm the delivery date'],
  [true, 'share with us what you found in the audit'], [true, 'your take on the competitor launch would be great'], [true, 'please describe your experience with kubernetes'],
  // whisper-like: lowercase, no punctuation, fragments
  [true, 'so what do you think about moving the deadline'], [true, 'and then how soon can your team start'], [true, 'you ok with that timeline'], [true, 'is that doable by end of month'],
  [true, 'wait so who approved that'],
  // with the line before
  [true, 'why did it jump in march', 'so I looked at the churn data'], [true, 'can you summarize what you found', 'we finished the audit'], [true, 'your thoughts', 'ok next topic is pricing'],
  [true, 'tell me where the project stands', 'alright'],
  // rhetorical and stray question marks
  [false, 'who knows, honestly?'], [false, 'what are the odds?'], [false, 'right?'], [false, 'you know?'], [false, "it's a mess, isn't it?"], [false, "I mean, who would've thought?"],
  [false, 'the demo went great, right? everyone loved it'], [false, 'okay? so that is settled'], [false, 'yeah? cool'], [false, 'why not, I say'],
  // what/how/when statements
  [false, "what I'm saying is the launch slipped"], [false, 'how we ended up here was a long story'], [false, 'what happened was the deploy failed'], [false, 'how this works is the client retries twice'],
  [false, 'when we launched the traffic doubled'], [false, 'where we ended up was a compromise'], [false, 'which is why we moved the date'], [false, 'who we hired last month starts monday'],
  [false, 'what matters is that customers are happy'], [false, 'how I see it we have two options'],
  // status
  [false, 'the migration finished on tuesday'], [false, "we're on track for the rollout next week"], [false, 'revenue came in above plan'], [false, 'legal signed off yesterday'],
  [false, "I'll send the contract this afternoon"], [false, 'engineering has started on the new design'], [false, 'the budget is approved'],
  // small talk
  [false, 'thanks everyone for joining'], [false, 'sorry I was on mute'], [false, 'nice weather out there today'], [false, 'yeah that makes sense'], [false, "okay let's move on"],
  [false, 'sounds good'], [false, 'hard to believe it is already november'], [false, 'have a great weekend everyone'], [false, 'um yeah so basically that is it'],
  // fragments
  [false, 'mm-hmm'], [false, 'and then'], [false, 'so anyway'], [false, 'the other thing'],
  // with the line before
  [false, "sure I'll send it after the call", 'can you share the deck'], [false, 'that is what I was going to say', "what's the timeline"], [false, "we're fine there", 'so about the budget'],
  [false, 'I think Dana does', 'who owns the onboarding doc'],
]

const prf = (rows: { y: boolean; p: boolean }[]) => {
  const tp = rows.filter((r) => r.y && r.p).length, fp = rows.filter((r) => !r.y && r.p).length, fn = rows.filter((r) => r.y && !r.p).length
  const P = tp / (tp + fp || 1), R = tp / (tp + fn || 1)
  return { P, R, F1: (2 * P * R) / (P + R || 1), tp, fp, fn }
}
const pct = (s: number[], q: number) => [...s].sort((a, b) => a - b)[Math.min(s.length - 1, Math.floor(q * s.length))]!
const row = (name: string, r: ReturnType<typeof prf>) => `${name.padEnd(34)} P ${r.P.toFixed(2)}  R ${r.R.toFixed(2)}  F1 ${r.F1.toFixed(2)}  (tp ${r.tp} fp ${r.fp} fn ${r.fn})`

function parentKey(): void {
  if (process.env.ANTHROPIC_API_KEY) return
  try {
    const m = /^ANTHROPIC_API_KEY=(.+)$/m.exec(readFileSync(new URL('../../../../../../../../.env', import.meta.url), 'utf8')) // never printed
    if (m) process.env.ANTHROPIC_API_KEY = m[1]!.trim().replace(/^["']|["']$/g, '')
  } catch { /* no key: skip the OpenAI row */ }
}

test('question check eval: regex vs local vs openai', { skip: !process.env.BOATHOUSE_EVAL_QCHECK || !llamaPath(), timeout: 600_000 }, async () => {
  await embedServer.ensure()
  const text = (l: L) => (l[2] ? l[2] + ' ' : '') + l[1]
  const reg = SET.map((l) => looksLikeQuestion(l[1]))
  const warm = await classify('warm up'), scores: (number | null)[] = []
  const ms: number[] = []
  for (const l of SET) { const t0 = performance.now(); scores.push(await classify(text(l))); ms.push(performance.now() - t0) }
  if (warm === null || scores.some((s) => s === null)) throw new Error('classify returned null: embedder not usable')
  const out: string[] = []
  const mode = (name: string, f: (i: number) => boolean) => out.push(row(name, prf(SET.map((l, i) => ({ y: l[0], p: f(i) })))))
  const veto = (v: number, i: number) => reg[i]! && scores[i]! >= v
  mode('regex alone', (i) => reg[i]!)
  mode(`regex + local veto (<${VETO})`, (i) => veto(VETO, i))
  mode(`full local (veto ${VETO}, catch >${CATCH})`, (i) => veto(VETO, i) || (!reg[i]! && scores[i]! > CATCH))
  out.push('', 'sweep (veto only / catch added to veto 0)')
  for (const v of [-0.02, -0.01, 0, 0.01, 0.02, 0.03]) mode(`  veto < ${v}`, (i) => veto(v, i))
  for (const c of [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.07]) mode(`  catch > ${c}`, (i) => veto(VETO, i) || (!reg[i]! && scores[i]! > c))
  out.push('', `classify warm: p50 ${pct(ms, 0.5).toFixed(1)} ms, p95 ${pct(ms, 0.95).toFixed(1)} ms over ${ms.length} lines`)
  const bad = SET.map((l, i) => ({ l, i })).filter(({ l, i }) => l[0] !== (veto(VETO, i) || (!reg[i]! && scores[i]! > CATCH)))
  out.push('', 'full-local misses (score, label, line):', ...bad.map(({ l, i }) => `  ${scores[i]!.toFixed(3)} ${l[0] ? 'Q' : 'N'} ${text(l)}`))

  parentKey()
  const { ctx, cleanup } = makeCtx(createClaude(process.env.ANTHROPIC_API_KEY))
  try {
    if (!process.env.ANTHROPIC_API_KEY) out.push('', 'background model: no key resolved, skipped')
    else {
      const ask = 'Is this a question or request addressed to the listener that they may need to answer now? Rhetorical questions and statements are not.'
      const p: (number | null)[] = SET.map(() => null), lat: number[] = []
      for (let i = 0; i < SET.length; i++) if (reg[i]) {
        const t0 = performance.now()
        try { p[i] = await predicate(ctx, text(SET[i]!), ask) } catch (e) { out.push(`  openai error: ${(e as Error).message.slice(0, 120)}`); break }
        lat.push(performance.now() - t0)
      }
      for (const th of [0.3, 0.5, 0.7]) mode(`regex + openai veto (<${th})`, (i) => reg[i]! && !(p[i] !== null && p[i]! < th))
      if (lat.length) out.push(`decisions latency: p50 ${pct(lat, 0.5).toFixed(0)} ms, p95 ${pct(lat, 0.95).toFixed(0)} ms over ${lat.length} calls`)
    }
  } finally { cleanup() }
  console.log(`\nquestion check eval (${SET.length} lines, ${SET.filter((l) => l[0]).length} questions)\n${out.join('\n')}`)
  embedServer.stop()
})
