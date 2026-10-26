/** Palette search eval: a small seeded corpus (chats, files, memory) and labeled queries; keyword-only vs hybrid (BM25 lists + fake-embedder vectors, fused by RRF). Deterministic, no network. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFile } from '../plugins/files/tools.js'
import { fakeRetrieval } from '../plugins/retrieval/fake.js'
import { searchAll } from '../search.js'
import { FakeClaude, makeCtx } from '../testutil.js'

// [query, kind of match, labels of the relevant items]
const QUERIES: [string, 'exact' | 'stem' | 'paraphrase', string[]][] = [
  ['lisbon', 'exact', ['chat:flight', 'file:itinerary']],
  ['passport', 'exact', ['chat:passport']],
  ['oolong', 'exact', ['mem:tea']],
  ['bicycle', 'exact', ['mem:bike']],
  ['tax', 'exact', ['file:tax']],
  ['vitamins', 'exact', ['file:vitamins']],
  ['flights', 'stem', ['chat:flight']],
  ['appointments', 'stem', ['chat:dentist']],
  ['renewing passports', 'stem', ['chat:passport']],
  ['doctor', 'paraphrase', ['mem:doctor']],
  ['buy automobile', 'paraphrase', ['mem:car']],
  ['cheap vehicle', 'paraphrase', ['mem:car']],
]

async function run() {
  const { plugin, r } = fakeRetrieval()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin], { retrieval: 'fake' })
  try {
    const bot = ctx.agents.list().find((a) => a.isMain)!.id
    const key = new Map<string, string>() // label -> kind:id
    for (const [l, text] of [['flight', 'booked the flight to Lisbon for March'], ['passport', 'remind me to renew the passport'], ['dentist', 'the dentist appointment is on Tuesday']] as const)
      key.set(`chat:${l}`, `chat:${ctx.tx.add(bot, 's', { kind: 'user_message', text, initiator: 'user' }).entryId}`)
    for (const [l, p, text] of [['itinerary', 'travel/lisbon-itinerary.md', 'Hotels and trains for the Portugal trip'], ['tax', 'finance/tax-2025.md', 'Quarterly estimated payments and deductions'], ['vitamins', 'health/vitamins.md', 'Daily supplements schedule']] as const) {
      const f = createFile(ctx, bot, p, text, 'owner')
      r.upsert({ id: `file:${f.id}`, owner: bot, kind: 'file', ref: f.id, title: p, text, updatedAt: 1 })
      key.set(`file:${l}`, `file:${f.id}`)
    }
    const mem = ctx.slots.get('memory')
    for (const [l, text] of [['tea', 'likes oolong tea in the morning'], ['doctor', 'his physician is Dr Okafor'], ['car', 'wants to purchase an inexpensive vehicle'], ['bike', 'owns a red bicycle']] as const) {
      await mem.note(bot, text)
      const line = (await mem.list({})).find((x) => x.text === text)!
      r.upsert({ id: `memory:${line.id}`, owner: bot, kind: 'memory', ref: line.id, title: 'memory', text, updatedAt: 1 })
      key.set(`mem:${l}`, `memory:${line.id}`)
    }
    await r.idle()
    const score = async (semantic: boolean) => {
      const rows: { type: string; hit5: number; rr: number }[] = []
      for (const [q, type, rel] of QUERIES) {
        const want = new Set(rel.map((l) => key.get(l)!))
        const ids = (await searchAll(ctx, q, { semantic })).map((h) => `${h.kind}:${h.id}`)
        const rank = ids.findIndex((i) => want.has(i))
        rows.push({ type, hit5: rank >= 0 && rank < 5 ? 1 : 0, rr: rank >= 0 ? 1 / (rank + 1) : 0 })
      }
      const avg = (f: (x: (typeof rows)[number]) => number, t?: string) => { const s = rows.filter((x) => !t || x.type === t); return s.reduce((a, x) => a + f(x), 0) / s.length }
      return { recall5: avg((x) => x.hit5), mrr: avg((x) => x.rr), paraphraseR5: avg((x) => x.hit5, 'paraphrase'), exactR5: avg((x) => x.hit5, 'exact'), stemR5: avg((x) => x.hit5, 'stem') }
    }
    return { keyword: await score(false), hybrid: await score(true) }
  } finally {
    cleanup()
  }
}

test('eval: hybrid search never loses to keyword and recovers paraphrases', async () => {
  const { keyword, hybrid } = await run()
  const f = (n: number) => n.toFixed(2)
  console.log(`\nmode     recall@5  MRR   exact  stem  paraphrase\n${[['keyword', keyword], ['hybrid', hybrid]].map(([n, s]) => { const x = s as typeof keyword; return `${String(n).padEnd(8)} ${f(x.recall5).padEnd(9)} ${f(x.mrr).padEnd(5)} ${f(x.exactR5).padEnd(6)} ${f(x.stemR5).padEnd(5)} ${f(x.paraphraseR5)}` }).join('\n')}`)
  assert.ok(hybrid.recall5 >= keyword.recall5 && hybrid.mrr >= keyword.mrr - 0.05, 'hybrid regressed')
  assert.ok(hybrid.paraphraseR5 > keyword.paraphraseR5, 'paraphrase recall did not improve')
  assert.ok(hybrid.recall5 >= 0.9, `hybrid recall@5 ${hybrid.recall5}`)
  assert.ok(keyword.exactR5 >= 0.9 && hybrid.exactR5 >= keyword.exactR5)
})
