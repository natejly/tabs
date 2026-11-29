import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { SlotError } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { transcriberFor } from './index.js'
import { markVerified } from '../../download.js'
import { MODEL_SHA256, setTools } from './whisper.js'

beforeEach(() => { delete process.env.OPENAI_API_KEY; setTools({ whisper: '/fake/whisper-cli', brew: null, ffmpeg: null }) })
afterEach(() => { delete process.env.OPENAI_API_KEY; setTools(undefined) })

const mk = (model = true) => {
  const m = makeCtx(new FakeClaude([]))
  if (model) { fs.mkdirSync(path.join(m.root, 'whisper'), { recursive: true }); const f = path.join(m.root, 'whisper', 'ggml-base.en.bin'); fs.writeFileSync(f, 'x'); markVerified(f, MODEL_SHA256['base.en']!) }
  m.ctx.settings.put({ capabilities: { transcriber: 'openai' } }, 'owner')
  return m
}
const wav = { bytes: Buffer.from('abc'), mime: 'audio/wav' }
const exec = { execFile: async () => ({ stdout: ' local text ' }) }
const rows = (ctx: ReturnType<typeof mk>['ctx']) => ctx.db.prepare('SELECT source, model, billing FROM usage_calls ORDER BY at').all() as { source: string; model: string; billing: string }[]

test('STT: OpenAI chosen, no key, local ready -> local whisper (billing local); not ready -> a slot error', async () => {
  const { ctx, cleanup } = mk()
  try {
    const t = transcriberFor(ctx, exec)
    assert.equal((await t.transcribe(wav)).text, 'local text')
    assert.deepEqual(rows(ctx).map((r) => [r.source, r.billing]), [['stt', 'local']])
    const j = (await (await createApp(ctx, 'tok').request('/api/transcription', { headers: { authorization: 'Bearer tok' } })).json()) as { transcriber: unknown }
    assert.deepEqual(j.transcriber, { chosen: 'openai', effective: 'local', openaiReady: false, fallback: true })
    setTools({ whisper: null })
    assert.throws(() => transcriberFor(ctx, exec), (e) => e instanceof SlotError)
  } finally { cleanup() }
})

// Removed with the pasted OpenAI key: "with a key OpenAI is used and recorded; 429 / outage / offline fall back to local" and "a rejected key (401/403) is surfaced, not hidden by local whisper". Nothing can hold a key now, so transcriberFor only ever picks local whisper (the cloud branch in transcriberFor is dead until an owner decides how transcription should reach OpenAI again).
