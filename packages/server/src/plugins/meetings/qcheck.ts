import type { Embedder } from '../retrieval/embedder.js'
import { looksLikeQuestion } from '@boathouse/protocol'
import { LlamaEmbedder, embedServer, noLlamaHint, llamaPath } from '../retrieval/llama.js'

/** Score below VETO drops a regex hit; above CATCH, a line the regex missed counts as a question. Tuned on src/eval/qcheck.eval.test.ts. */
// ponytail: EmbeddingGemma 2 scores span only about +-0.1, hence the tiny thresholds; the eval set is small and hand-written, so they are a guess. Veto is conservative, catch favours precision.
export const VETO = 0
export const CATCH = 0.01

// ponytail: hand-written exemplars; grow them from real misses (and re-run the eval) rather than adding a trained layer.
const YES = [
  "what's the status of the migration", 'can you walk me through the rollout plan', "I'd love your take on the Q3 numbers", 'walk me through the rollout plan',
  'curious what you think about pricing', 'tell me about your last project', 'how long will the api work take', 'do we have budget for another contractor',
  'when can you send the contract over', 'could you share your screen', 'what do you think we should do about the delay', 'any update on the security review',
  'who owns the onboarding doc', 'remind me what we decided last week', 'would you be able to take the lead on this', 'can you explain how the billing works',
  'why did the churn go up in march', "what's your timeline for the launch", 'I want to hear your thoughts on the hiring plan', 'let me know where we landed on the vendor',
  'help me understand why the build failed', 'do you have any concerns about the deadline', 'which option are you leaning toward', 'is that something you can get done by friday',
  "so what's the plan for the next sprint",
]
const NO = [
  'who knows, right?', 'what I mean is we shipped late', 'how we got here was messy', 'we finished the migration on tuesday', 'the rollout is on track for next week',
  'thanks everyone for joining today', 'yeah that makes sense', "okay great, let's move on", "I'll send the contract over this afternoon", "great weather we've been having",
  'what a great quarter that was', "that's what I was afraid of", 'the numbers came in higher than expected', "so yeah, that's basically the whole story", "isn't it funny how that works",
  'we talked about this already last week', "I think we're good on budget", 'how it works is the server polls every minute', "anyway, I'll let you get back to it", 'right? you know what I mean?',
  'sorry, I was on mute', 'what happened next was that the build broke', "can't believe it's already october", 'the design is done and engineering has started', 'so basically my plan is to ship on friday',
]

let emb: Embedder = new LlamaEmbedder()
let vecs: Promise<Float32Array[]> | undefined
/** Test hook: swap the embedder (drops the cached exemplar vectors). */
export const setQcheckEmbedder = (e: Embedder): void => { emb = e; vecs = undefined }

const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s }
const top3 = (q: Float32Array, v: Float32Array[]) => v.map((x) => dot(q, x)).sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x / 3, 0)

/** Mean top-3 cosine to question exemplars minus to non-question exemplars (>0 leans question), or null when the embedder is cold (it warms) or failed. Never waits on a cold start. */
export async function classify(text: string, o: { signal?: AbortSignal } = {}): Promise<number | null> {
  try {
    if (emb.ready && !emb.ready()) return null
    const p = vecs ??= emb.embed([...YES, ...NO], 'document').catch((e) => { vecs = undefined; throw e }) // embedded once, kept in memory
    const [all, [q]] = await Promise.all([p, emb.embed([text], 'document', o)])
    return top3(q!, all.slice(0, YES.length)) - top3(q!, all.slice(YES.length))
  } catch { return null }
}

/** The one question decision every caller goes through. When the local classifier is unavailable (no or old llama-server, model unsupported, request error) it falls back to the regex detector instead of detecting nothing. */
export async function isQuestion(text: string, o: { signal?: AbortSignal } = {}): Promise<boolean> {
  const regex = looksLikeQuestion(text)
  const s = await classify(text, o)
  return s === null ? regex : regex ? s >= VETO : s > CATCH
}

/** For Settings: is the local classifier usable, or are we on the regex fallback and why. */
export function classifierStatus(): { active: boolean; message: string } {
  if (!llamaPath()) return { active: false, message: `Using regex fallback: ${noLlamaHint()}` }
  if (embedServer.state() === 'failed' || embedServer.error) return { active: false, message: `Using regex fallback: ${embedServer.error ?? 'llama-server failed'}` }
  return { active: true, message: embedServer.state() === 'ready' ? 'Local classifier: active' : 'Local classifier: warming up (regex until ready)' }
}
