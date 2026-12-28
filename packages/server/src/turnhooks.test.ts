import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, ClaudeClient } from './claude.js'
import { BlockStreams } from './loop.js'
import { FakeBox, FakeClaude, holdFirstCall, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { ToolDef, TurnState } from './tools/types.js'
import { legible } from './transcript.js'

/** The generic ToolDef hooks for a call after which silence is the right end of a turn: `quietAfter`, `quietEnd`, and what a call may read of its turn (`soFar`). */

type Script = ConstructorParameters<typeof FakeClaude>[0]
const tool = (name: string, extra: Partial<ToolDef>): ToolDef => ({ name, description: name, required: [], properties: {}, readOnly: true, summary: () => 's', run: async () => 'done', ...extra })
const boom = tool('acme_boom', { run: async () => { throw new Error('no') } })
const work = tool('acme_work', {})
interface C { claude: FakeClaude; ctx: ReturnType<typeof makeCtx>['ctx']; id: string; go(t?: string): Promise<void>; texts(): string[]; notices(): string[]; nudges(): string[]; last(): unknown; heard: string[] }
async function run(script: Script, tools: ToolDef[], fn: (c: C) => Promise<void>): Promise<void> {
  const claude = new FakeClaude(script)
  const heard: string[] = []
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [{ id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: tools.map((t) => t.name), outbound: [], defaultEnabled: false, tools, turnDone: (_c: unknown, e: { text: string }) => { heard.push(e.text) } } as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    const bodies = () => ctx.tx.page(main.id).map((e) => e.body)
    await fn({
      claude, ctx, id: main.id, heard,
      go: async (t = 'go') => { await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: t }); await ctx.loop.idle(main.id) },
      texts: () => bodies().flatMap((b) => (b.kind === 'assistant_text' && b.text.trim() ? [b.text] : [])),
      notices: () => bodies().flatMap((b) => (b.kind === 'notice' ? [b.text] : [])),
      nudges: () => ctx.trace.tail(200).filter((l) => l.includes('"nudge"')).map((l) => (JSON.parse(l) as { kind: string }).kind),
      last: () => ctx.msgs.load(ctx.agents.get(main.id)!.currentSessionId).at(-1),
    })
  } finally { cleanup() }
}
/** A tool whose calls allow silence; `ends` notes what `quietEnd` was given. */
const quiet = (ends: unknown[] = [], extra: Partial<ToolDef> = {}) => tool('acme_quiet', { quietAfter: (o) => o.startsWith('done'), quietEnd: (i) => { ends.push(i.n) }, ...extra })
const Q = (id = 'q1', n = 1) => toolUse(id, 'acme_quiet', { n })
const W = (id = 'w1') => toolUse(id, 'acme_work', {})
const silence: [string, Block[]][] = [['NO_REPLY', [text('NO_REPLY')]], ['odd case', [text(' No_reply. ')]], ['empty text', [text('')]], ['nothing', []], ['an emoji', [text('👍')]], ['underscores', [text('_NO_REPLY_')]]]

test('quietAfter: silence right after it ends the turn, without a nudge, a notice or a bubble, and quietEnd runs once per call', async () => {
  for (const [what, reply] of silence) {
    const ends: unknown[] = []
    await run([[Q('q1', 1), Q('q2', 2)], reply], [quiet(ends)], async (c) => {
      await c.go()
      assert.deepEqual([c.claude.calls.length, c.nudges(), c.notices(), ends, c.heard], [2, [], [], [1, 2], ['']], what)
      assert.ok(!c.ctx.tx.page(c.id).some((e) => e.body.kind === 'assistant_text'), `${what}: no row, not a blank one either`)
      assert.deepEqual(c.last(), { role: 'assistant', content: [{ type: 'text', text: 'NO_REPLY' }] }, `${what}: the history does not read as if a reply was missing`)
    })
  }
})

test('quietAfter: silence is not right when something else was done, before, beside or after it, or when the call itself says no or failed', async () => {
  const no = quiet([], { run: async () => 'open' })
  const cases: [string, Script, ToolDef[]][] = [
    ['before', [[W()], [Q()]], [quiet(), work]],
    ['beside', [[Q(), W()]], [quiet(), work]],
    ['after', [[Q()], [W()]], [quiet(), work]],
    ['a failed call', [[Q(), toolUse('b1', 'acme_boom', {})]], [quiet(), boom]],
    ['its output says no', [[Q()]], [no]],
    ['one says yes, one says no', [[Q('q1', 1), Q('q2', 2)]], [quiet([], { run: async (i) => (i.n === 1 ? 'done' : 'open') })]],
    ['it failed', [[Q()]], [quiet([], { run: async () => { throw new Error('no') } })]],
    ['no hook', [[Q()]], [tool('acme_quiet', {})]],
  ]
  for (const [what, steps, tools] of cases) {
    const ends: unknown[] = []
    for (const t of tools) if (t.quietEnd) t.quietEnd = (i) => { ends.push(i.n) }
    await run([...steps, [text('NO_REPLY')], [text('Told.')]], tools, async (c) => {
      await c.go()
      assert.deepEqual([c.nudges().includes('empty'), c.texts(), ends], [true, ['Told.'], []], what)
    })
  }
})

test('an emoji alone after work is the reply, as without a quiet call: it shows', () => run([[Q(), W()], [text('👍')]], [quiet(), work], async (c) => {
  await c.go()
  assert.deepEqual([c.texts(), c.nudges()], [['👍'], []])
}))

test('a failed quiet call that is made again leaves nothing to tell: silence is right behind the second one', () => {
  let n = 0
  const ends: unknown[] = []
  return run([[Q('q1', 1)], [Q('q2', 2)], [text('NO_REPLY')]], [quiet(ends, { run: async () => { if (!n++) throw new Error('bad id'); return 'done' } })], async (c) => {
    await c.go()
    assert.deepEqual([c.claude.calls.length, c.texts(), c.nudges().includes('empty'), ends], [3, [], false, [2]])
  })
})

test('a search the provider ran itself is work, also with words beside it', async () => {
  const server = [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [] }] as unknown as Block[]
  for (const first of [[...server, Q()], [text('Hello there.'), ...server, Q()]]) await run([first, [text('NO_REPLY')], [text('Told.')]], [quiet()], async (c) => {
    await c.go()
    assert.deepEqual(c.nudges(), ['empty'])
  })
  const ends: unknown[] = []
  await run([[Q()], [...server, text('NO_REPLY')], [text('Told.')]], [quiet(ends)], async (c) => { await c.go(); assert.deepEqual([c.nudges(), ends], [['empty'], []]) }) // searched in the silent step itself
})

test('a step the provider paused was work too: silence behind it is asked again', () => {
  const ends: unknown[] = []
  return run([[Q()], [text('')], [text('NO_REPLY')], [text('Told.')]], [quiet(ends)], async (c) => {
    const orig = c.claude.stream.bind(c.claude)
    c.claude.stream = async (req, h) => { const m = await orig(req, h); return c.claude.calls.length === 2 ? { ...m, content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }], stop_reason: 'pause_turn' } as never : m }
    await c.go()
    assert.deepEqual([c.nudges(), c.texts(), ends], [['empty'], ['Told.'], []])
  })
})

test('words, then work, then a quiet call: the words were from before the work, so its result is still owed', () => {
  const ends: unknown[] = []
  return run([[text('Two are open.'), Q()], [W()], [Q('q2', 2)], [text('NO_REPLY')], [text('It went to Bob.')]], [quiet(ends), work], async (c) => {
    await c.go()
    assert.deepEqual([c.nudges(), c.texts().at(-1), ends], [['empty'], 'It went to Bob.', []])
  })
})

test('words after it: they are the reply, and quietEnd does not run', async () => {
  const ends: unknown[] = []
  await run([[Q()], [text('Here it is.')]], [quiet(ends)], async (c) => { await c.go(); assert.deepEqual([c.texts(), c.heard, ends], [['Here it is.'], ['Here it is.'], []]) })
  await run([[Q()], [text('Here it is.'), W()], [text('NO_REPLY')], [text('Told.')]], [quiet(ends), work], async (c) => { await c.go(); assert.deepEqual([c.texts(), ends], [['Here it is.', 'Told.'], []]) })
  await run([[Q('q1', 1)], [text('Here it is.'), Q('q2', 2)], []], [quiet(ends)], async (c) => { await c.go(); assert.deepEqual([c.texts(), ends], [['Here it is.'], []]) })
})

test('Stop, an error or a refusal after it: quietEnd does not run', async () => {
  const ends: unknown[] = []
  await run([[Q()], () => { throw new Error('provider fell over') }], [quiet(ends)], async (c) => { await c.go(); assert.deepEqual(ends, []) })
  const stop = (reason: string): Promise<void> => run([[Q()], []], [quiet(ends)], async (c) => {
    const orig = c.claude.stream.bind(c.claude)
    c.claude.stream = async (req, h) => {
      const m = await orig(req, h)
      if (c.claude.calls.length < 2) return m
      if (reason === 'stop') void c.ctx.loop.interrupt(c.id)
      return reason === 'stop' ? m : { ...m, stop_reason: reason as 'refusal' }
    }
    await c.go()
    assert.deepEqual([c.claude.calls.length, ends], [2, []], reason)
  })
  await stop('stop')
  await stop('refusal')
})

test('a quietEnd that throws does not cost the turn, and the others still run', () => {
  const ends: unknown[] = []
  return run([[Q('q1', 1), Q('q2', 2)], []], [quiet([], { quietEnd: (i) => { if (i.n === 1) throw new Error('bug'); ends.push(i.n) } })], async (c) => {
    await c.go()
    assert.deepEqual([ends, c.heard], [[2], ['']])
  })
})

test('after a nudge words are owed, whatever quiet call follows', async () => {
  const ends: unknown[] = []
  await run([[], [text('NO_REPLY')]], [quiet(ends)], async (c) => { await c.go(); assert.deepEqual(c.nudges(), ['empty']) })
  await run([[], [Q()], []], [quiet(ends)], async (c) => { await c.go(); assert.deepEqual([c.nudges(), c.notices().length, ends], [['empty'], 1, []]) })
  await run([[Q(), toolUse('b1', 'acme_boom', {})], [text('👍')], [text('NO_REPLY')], [text('Told.')]], [quiet(ends), boom], async (c) => { await c.go(); assert.deepEqual([c.nudges(), c.texts().at(-1), ends], [['error', 'recover', 'empty'], 'Told.', []]) })
  await run([[text("I'll create the file now.")], [Q()], [], [text('Created it.')]], [quiet(ends)], async (c) => {
    await c.go()
    assert.deepEqual([c.nudges(), c.texts().at(-1), ends], [['promise', 'empty'], 'Created it.', []])
  })
})

test('words beside a quiet call that only announce something leave it open, also after work or a call that failed', async () => {
  for (const [first, say] of [[[], "I'll fix it now."], [[[W()]], 'Let me check that.'], [[[toolUse('b1', 'acme_boom', {})]], "I'll fix it now."]] as [Block[][], string][]) {
    const ends: unknown[] = []
    await run([...first, [text(say), Q()], [text('NO_REPLY')], [text('It is fixed.')]], [quiet(ends), work, boom], async (c) => {
      await c.go()
      assert.deepEqual([c.nudges().at(-1), c.texts().at(-1), ends], ['empty', 'It is fixed.', []], say)
    })
  }
})

test('words with only a quiet call and silence behind them are checked like any other reply', async () => {
  const add = toolUse('f1', 'file_create', { path: 'a.txt', content: 'hi' })
  const after = async (tail: Block[][]): Promise<string[]> => {
    let nudges: string[] = []
    await run([[add], ...tail, [text('I read it back, it is there.')]], [quiet(), tool('file_create', { readOnly: false, properties: { path: { type: 'string' }, content: { type: 'string' } } })], async (c) => {
      await c.go()
      nudges = c.nudges()
    })
    return nudges
  }
  assert.deepEqual(await after([[text('I wrote a.txt.')]]), ['verify'])
  assert.deepEqual(await after([[text('I wrote a.txt.'), Q()], [text('NO_REPLY')]]), ['verify'])
})

test('an open plan step: silence does not end the turn', () => {
  const ends: unknown[] = []
  const todo = (status: string) => toolUse(`t-${status}`, 'todo_write', { todos: [{ content: 'Fix the header', status }] })
  return run([[todo('in_progress')], [text('Started.'), Q()], [text('NO_REPLY')], [todo('completed')], [text('Fixed.')]], [quiet(ends)], async (c) => {
    await c.go()
    assert.deepEqual([c.nudges()[0], c.texts().at(-1), ends], ['plan', 'Fixed.', []])
  })
})

test('the turn still hands on words it had shown before it ended in silence', async () => {
  for (const script of [[[text('All good.'), Q()], []], [[text('Two are open.'), Q()], []]] as Script[]) await run(script, [quiet()], async (c) => {
    const said = ((script[0] as Block[])[0] as { text: string }).text
    await c.go()
    assert.deepEqual([c.heard, c.texts(), c.nudges()], [[said], [said], []])
  })
  // a reply cut off at the output limit and continued counts whole
  await run([[text('The first half, ')], [text('and the rest.'), Q()], []], [quiet()], async (c) => {
    const step = c.claude.stream.bind(c.claude)
    c.claude.stream = async (req, h) => { const m = await step(req, h); return c.claude.calls.length === 1 ? { ...m, stop_reason: 'max_tokens' } : m }
    await c.go()
    assert.deepEqual(c.heard, ['The first half, and the rest.'])
  })
  // filler beside working calls is none
  await run([[text('Let me check.'), W()], [text('It is fine.'), Q()], []], [quiet(), work], async (c) => { await c.go(); assert.deepEqual(c.heard, ['It is fine.']) })
})

test('filler beside a quiet call behind work is taken back as ever, so the words are asked for again', () => run([[W()], [text('Let me tidy that up.'), Q()], [], [text('I moved it to 5pm.')]], [quiet(), work], async (c) => {
  await c.go()
  assert.deepEqual([c.texts(), c.nudges()], [['I moved it to 5pm.'], ['empty']])
}))

test('a message sent during the silent step is answered by the same turn, after quietEnd ran', () => {
  const ends: unknown[] = []
  return run([[Q()], [], [text('Sunny.')]], [quiet(ends)], async (c) => {
    const orig = c.claude.stream.bind(c.claude)
    c.claude.stream = async (req, h) => { const m = await orig(req, h); if (c.claude.calls.length === 2) await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'and the weather?' }); if (c.claude.calls.length === 3) assert.deepEqual(ends, [1]); return m }
    await c.go()
    assert.deepEqual([c.texts(), ends, c.nudges(), c.heard], [['Sunny.'], [1], [], ['Sunny.']])
  })
})

test('that late message is owed words: silence for it is asked again', () => {
  const ends: unknown[] = []
  return run([[Q()], [text('NO_REPLY')], [text('NO_REPLY')], [text('Sunny.')]], [quiet(ends)], async (c) => {
    const orig = c.claude.stream.bind(c.claude)
    c.claude.stream = async (req, h) => { const m = await orig(req, h); if (c.claude.calls.length === 2) await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'and the weather?' }); return m }
    await c.go()
    assert.deepEqual([c.nudges(), c.texts(), ends], [['empty'], ['Sunny.'], [1]])
  })
})

test('a send-now read just as a step with calls ends is owed words too', () => {
  const ends: unknown[] = []
  return run([[Q()], [Q('q2', 2)], [text('NO_REPLY')], [text('A reply.')]], [quiet(ends)], async (c) => {
    const orig = c.claude.stream.bind(c.claude), client: ClaudeClient = c.claude
    c.claude.stream = async (req, h) => {
      const m = await orig(req, h)
      if (c.claude.calls.length !== 2) return m
      client.interrupt = () => true // the step is as good as over: it ends by itself, with its call
      await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'and B?', now: true })
      client.interrupt = () => false
      return m
    }
    await c.go()
    assert.deepEqual([c.nudges(), c.texts(), ends], [['empty'], ['A reply.'], []])
  })
})

test('a message sent while the quiet call runs is owed a reply: silence is asked again', () => run([[Q()], [], [text('A reply.')]], [quiet([], { run: () => new Promise((r) => setTimeout(() => r('done'), 200)) })], async (c) => {
  await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 'm1', text: 'go' })
  await waitFor(() => c.claude.calls.length === 1)
  await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'and B?' })
  await c.ctx.loop.idle(c.id)
  assert.deepEqual([c.nudges(), c.texts()], [['empty'], ['A reply.']])
}))

test('the owner\'s send-now that cuts the silent step is owed a reply too', async () => {
  const now = (c: C) => c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'and B?', now: true })
  await run([[Q()], [text('NO_REPLY')], [text('A reply.')]], [quiet()], async (c) => {
    const step = c.claude.stream.bind(c.claude)
    let cut = false
    c.claude.stream = async (req, h) => {
      if (cut || !c.claude.calls.length) return step(req, h)
      cut = true
      const aborted = new Promise<never>((_, no) => req.signal!.addEventListener('abort', () => no(new Error('aborted'))))
      await Promise.race([aborted, now(c)])
      return aborted
    }
    await c.go()
    assert.deepEqual([c.nudges(), c.texts()], [['empty'], ['A reply.']])
  })
})

/** A client that stops its own step on a send-now, and hands back what it had as a finished reply: `half`, in the n-th step. */
const cutAt = (c: C, n: number, half: string, t: string): void => {
  const step = c.claude.stream.bind(c.claude), client: ClaudeClient = c.claude
  let on = false
  client.interrupt = () => on
  c.claude.stream = async (req, h) => {
    if (c.claude.calls.length !== n || on) return step(req, h)
    on = true
    h.start('text')
    for (const d of half.match(/.{1,3}/gs)!) h.delta('text', d)
    await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: t, now: true })
    client.interrupt = () => false
    return { id: 'cut', type: 'message', role: 'assistant', model: req.model, content: [text(half)], stop_reason: 'end_turn' } as never
  }
}

test('a send-now that cuts the answer (a client that hands back the half as a reply): what was done is still owed words', async () => {
  for (const half of ['It went to', '(Interrupted: the owner sent a new message.)']) {
    const ends: unknown[] = []
    await run([[W()], [Q()], [text('NO_REPLY')], [text('It went to Bob, and he has to sign it.')]], [quiet(ends), work], async (c) => {
      cutAt(c, 1, half, 'thanks')
      await c.go()
      assert.deepEqual([c.nudges(), c.texts().at(-1), ends, c.heard], [['empty'], 'It went to Bob, and he has to sign it.', [], ['It went to Bob, and he has to sign it.']], half)
    })
  }
})

test('a send-now that cuts the silent word: no half of it shows, quietEnd runs, and only the new message is still owed a reply', async () => {
  for (const [tail, texts, nudges] of [[[[text('Two are open.')]], ['Two are open.'], []], [[[Q('q2', 2)], [text('NO_REPLY')], [text('Two are open.')]], ['Two are open.'], ['empty']]] as [Block[][], string[], string[]][]) {
    const ends: unknown[] = []
    await run([[Q()], ...tail], [quiet(ends)], async (c) => {
      cutAt(c, 1, 'NO_RE', 'and how many are open?')
      await c.go()
      assert.deepEqual([c.ctx.tx.page(c.id).flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body.text] : [])), ends, c.nudges()], [texts, [1], nudges])
    })
  }
})

test('a plain "No" is a word, though NO_REPLY starts with it', () => {
  const ends: unknown[] = []
  return run([[Q()], [text('No')]], [quiet(ends)], async (c) => { await c.go(); assert.deepEqual([c.texts(), ends], [['No'], []]) })
})

test('TurnState.soFar: nothing yet, or words beside quiet calls only; absent once the turn did, said or read anything else', async () => {
  const seen = async (script: Script, steer?: string): Promise<unknown[]> => {
    const out: unknown[] = []
    await run([...script, [text('Ok, done.')], [text('Ok, done.')]], [quiet([], { run: async (_i, c: { turn: TurnState }) => { out.push(c.turn.soFar); return 'done' } }), work], async (c) => {
      const hold = holdFirstCall(c.claude)
      await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 'm1', text: 'go' })
      await waitFor(hold.started)
      if (steer) await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: steer })
      hold.release()
      await c.ctx.loop.idle(c.id)
    })
    return out
  }
  for (const [say, want] of [['Two are open.', 'words'], ['谢谢', 'words'], ['No', 'words'], ['Let me check.', undefined], ['👍 !', 'nothing'], ['👍\n\nNO_REPLY', 'nothing'], ['', 'nothing']] as const) assert.deepEqual(await seen([[text(say), Q()]]), [want], say)
  assert.deepEqual(await seen([[Q()], [Q('q2')]]), ['nothing', 'nothing'])
  assert.deepEqual(await seen([[text('Two are open.'), Q()], [Q('q2')]]), ['words', 'words'])
  assert.deepEqual(await seen([[Q(), W()], [Q('q2')]]), [undefined, undefined])
  assert.deepEqual(await seen([[W()], [text('Two are open.'), Q()]]), ['words'])
  assert.deepEqual(await seen([[Q()], [Q('q2')]], 'thanks'), ['nothing', undefined]) // a message read since
  assert.deepEqual(await seen([[text('Two are open.')], [Q()]], 'thanks'), [undefined])
})

test('legible: a page of lines to write on takes no time', () => {
  const page = `${`${'_'.repeat(80)}\n`.repeat(200)}Name and date\n${'_'.repeat(9000)}`, t0 = Date.now()
  assert.deepEqual([page, '_No_', 'No', '__NO_REPLY__', '_NO_RE', '___', '👍'].map((t) => legible(t)), [true, true, true, false, false, false, false])
  assert.ok(Date.now() - t0 < 1000)
})

test('BlockStreams: text opens with its first letter; one with nothing to read in it waits for the end, and stays out of the chat where silence is right', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const t = { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'm' }
    const texts = () => ctx.tx.page(main.id).flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body.text] : []))
    const make = () => { const s = new BlockStreams(ctx, t, false); s.start('text'); return s }
    const a = make()
    a.delta('text', '👍')
    assert.deepEqual([texts(), a.seen()], [[], ''])
    a.finish([text('👍')], true)
    assert.deepEqual(texts(), [])
    const b = make()
    b.delta('text', '👍 Y'); b.delta('text', 'es')
    assert.equal(texts().length, 1)
    b.delta('text', '. NO_RE')
    assert.equal(b.seen(), '👍 Yes.') // half the silent word was not shown, so it was not seen
    b.finish([text('👍 Yes')], true)
    const c = make()
    c.delta('text', '🎉')
    c.finish([text('🎉')])
    assert.deepEqual(texts(), ['👍 Yes', '🎉'])
  } finally { cleanup() }
})

test('the connection drops in the middle of the silent word: the model is not told to go on from it, so its other half never shows', () => {
  const ends: unknown[] = []
  return run([[Q()], [text('NO_REPLY')]], [quiet(ends)], async (c) => {
    const { ProviderError } = await import('./providers/wire.js')
    const orig = c.claude.stream.bind(c.claude)
    let dropped = false
    c.claude.stream = async (req, h) => {
      if (dropped || !c.claude.calls.length) return orig(req, h)
      dropped = true
      h.start('text'); h.delta('text', 'NO_RE')
      throw new ProviderError('anthropic', 529, 'Overloaded')
    }
    await c.go()
    assert.ok(dropped && !JSON.stringify(c.claude.calls.at(-1)!.messages).includes('NO_RE"'))
    assert.deepEqual([c.texts(), c.nudges(), ends], [[], [], [1]])
  })
})
