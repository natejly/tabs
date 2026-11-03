import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_MEETING_PREFS } from '@boathouse/protocol'
import { ZodError } from 'zod'
import { kvGet, kvSet } from '../../db.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import plugin from './index.js'
import { meetingPrefs, setMeetingPrefs } from './prefs.js'

const setup = () => makeCtx(new FakeClaude([]))
const stored = (ctx: ReturnType<typeof setup>['ctx']) => ctx.settings.get().plugins?.meetings
const OLD = { notesModel: 'gpt-x', summary: false, fastSilenceMs: 500, questionCheck: 'off' }

test('no kv gives defaults; migrate with no kv writes nothing', async () => {
  const { ctx, cleanup } = setup()
  try {
    assert.deepEqual(meetingPrefs(ctx), DEFAULT_MEETING_PREFS)
    await plugin.migrate!(ctx)
    assert.equal(stored(ctx), undefined)
    assert.equal(kvGet(ctx.db, 'meetings.prefs_synced'), undefined)
  } finally { cleanup() }
})

test('kv-only prefs read the same before and after migrate; migrate is idempotent and keeps kv', async () => {
  const { ctx, cleanup } = setup()
  try {
    const raw = JSON.stringify({ ...OLD, bogus: 1, diarize: 'yes', fastSilenceMs2: 1 })
    kvSet(ctx.db, 'meetings.prefs', raw)
    const before = meetingPrefs(ctx)
    assert.deepEqual(before, { ...DEFAULT_MEETING_PREFS, ...OLD })
    await plugin.migrate!(ctx)
    assert.deepEqual(stored(ctx), OLD)
    assert.deepEqual(meetingPrefs(ctx), before)
    assert.equal(kvGet(ctx.db, 'meetings.prefs'), raw)
    assert.equal(kvGet(ctx.db, 'meetings.prefs_synced'), raw)
    const snap = JSON.stringify(ctx.settings.get().plugins)
    await plugin.migrate!(ctx)
    assert.equal(JSON.stringify(ctx.settings.get().plugins), snap)
  } finally { cleanup() }
})

test('setMeetingPrefs validates, writes both locations, round-trips', async () => {
  const { ctx, cleanup } = setup()
  try {
    assert.throws(() => setMeetingPrefs(ctx, { fastSilenceMs: 5 }), ZodError)
    assert.throws(() => setMeetingPrefs(ctx, { questionCheck: 'x' }), ZodError)
    const next = setMeetingPrefs(ctx, { summary: false, fastSilenceMs: 900 })
    assert.deepEqual(next, { ...DEFAULT_MEETING_PREFS, summary: false, fastSilenceMs: 900 })
    assert.deepEqual(meetingPrefs(ctx), next)
    assert.deepEqual(JSON.parse(kvGet(ctx.db, 'meetings.prefs')!), next)
    assert.deepEqual(stored(ctx), next)
    assert.equal(kvGet(ctx.db, 'meetings.prefs_synced'), kvGet(ctx.db, 'meetings.prefs'))
    await plugin.migrate!(ctx) // nothing to re-copy
    assert.deepEqual(meetingPrefs(ctx), next)
  } finally { cleanup() }
})

test('kv rewritten by an older build after sync is re-copied on the next migrate', async () => {
  const { ctx, cleanup } = setup()
  try {
    setMeetingPrefs(ctx, { summary: false, diarize: false })
    kvSet(ctx.db, 'meetings.prefs', JSON.stringify({ summary: true, diarize: false, liveExpand: false }))
    await plugin.migrate!(ctx)
    assert.equal(meetingPrefs(ctx).summary, true)
    assert.equal(meetingPrefs(ctx).liveExpand, false)
    assert.equal(stored(ctx)!.summary, true)
  } finally { cleanup() }
})

test('bad or non-object kv is dropped, never throws', async () => {
  const { ctx, cleanup } = setup()
  try {
    for (const raw of ['not json', 'null', '[1]', '"s"']) {
      kvSet(ctx.db, 'meetings.prefs', raw)
      await plugin.migrate!(ctx)
      assert.deepEqual(meetingPrefs(ctx), DEFAULT_MEETING_PREFS)
    }
  } finally { cleanup() }
})

test('halt returns 0', async () => {
  const { ctx, cleanup } = setup()
  try { assert.equal(await plugin.halt!(ctx), 0) } finally { cleanup() }
})
