import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { agentCount, foregroundWait, runningAgents } from '../renderer/src/plugins/claude-code/tab/model'
import { agentsLast, buildTimeline, foldNotes, mid, commandText, duration, stripAnsi, summarizeAgents, summarizeWorks, type Item, type Work } from '../renderer/src/plugins/claude-code/tab/timeline'

let n = 0
const ev = (e: Record<string, unknown>): CodeEvent => ({ seq: ++n, at: n * 1000, ...e }) as unknown as CodeEvent
const use = (id: string, name: string, input: unknown, x: Record<string, unknown> = {}) => ev({ kind: 'tool_use', id, name, input, ...x })
const res = (id: string, tail = '', isError = false) => ev({ kind: 'tool_result', toolUseId: id, tail, isError })
const text = (t: string) => ev({ kind: 'text', text: t })
const done = (durationMs = 22_000, subtype = 'success') => ev({ kind: 'result', costUsd: 0.1, turns: 1, durationMs, subtype })
const kinds = (xs: Item[]) => xs.map((x) => x.kind)
const works = (it: Item): Work[] => (it.kind === 'group' ? it.works : it.kind === 'work' ? [it.w] : [])

test('pairing: a result settles its call by id; failures keep the exit code and ANSI is stripped', () => {
  n = 0
  const t = buildTimeline([use('a', 'Bash', { command: 'bash -lc "pnpm test"' }), use('b', 'Read', { file_path: '/r/src/x.ts' }), res('b'), res('a', '\u001b[31mExit code 2\nboom\u001b[0m', true)])
  const [a, b] = [works(t[0]!)[0]!, works(t[0]!)[1]!]
  assert.equal(a.status, 'error'); assert.equal(a.exit, 2); assert.equal(a.output, 'Exit code 2\nboom'); assert.equal(a.command, 'pnpm test'); assert.equal(a.label, 'Failed pnpm test')
  assert.equal(b.status, 'ok'); assert.equal(b.tone, 'read'); assert.equal(b.label, 'Read x.ts')
  assert.equal(stripAnsi('\u001b[1mhi\u001b[0m'), 'hi'); assert.equal(commandText("sh -c 'ls'"), 'ls')
})

test('a subagent\'s spoken text is a reply child of its card (open, markdown); its thinking is not', () => {
  n = 0
  const t = buildTimeline([use('A', 'Task', { subagent_type: 'w', description: 'job', prompt: 'p' }), ev({ kind: 'text', text: '# Found\n- a', agent: 'w', parent: 'A' }), ev({ kind: 'thinking', text: 'hmm', agent: 'w', parent: 'A' }), res('A', 'done')])
  const card = works(t[0]!)[0]!
  assert.equal(card.children!.length, 2)
  assert.equal(card.children![0]!.reply, true); assert.equal(card.children![0]!.text, '# Found\n- a')
  assert.equal(card.children![1]!.reply, undefined)
})

test('tools map to kinds, edits count +/- lines', () => {
  n = 0
  const t = buildTimeline([
    use('1', 'Edit', { file_path: 'a.ts', old_string: 'x\ny', new_string: 'x\nz\nw' }), res('1'),
    use('2', 'Grep', { pattern: 'foo', path: '/r/src' }), res('2'), use('3', 'WebFetch', { url: 'https://a.dev/x' }), res('3'), use('4', 'mcp__gh__list_prs', { repo: 'a' }), res('4'), use('5', 'Write', { file_path: 'b.ts', content: 'a\nb\n' }), res('5'),
  ])
  const w = works(t[0]!)
  assert.deepEqual(w.map((x) => x.tone), ['edit', 'search', 'web', 'tool', 'edit'])
  assert.deepEqual([w[0]!.add, w[0]!.del], [3, 2]); assert.deepEqual([w[4]!.add, w[4]!.del], [2, 0])
  assert.equal(w[1]!.label, 'Searched foo in src'); assert.equal(w[3]!.label, 'List prs (gh)')
})

test('grouping: runs of 2+ merge under a summary, one stays a plain row, text breaks the run', () => {
  n = 0
  const t = buildTimeline([use('1', 'Bash', { command: 'a' }), res('1'), text('mid'), use('2', 'Bash', { command: 'b' }), res('2'), use('3', 'Bash', { command: 'c' }), res('3'), use('4', 'Read', { file_path: 'x' }), res('4')])
  assert.deepEqual(kinds(t), ['work', 'row', 'group'])
  assert.equal((t[2] as Extract<Item, { kind: 'group' }>).label, 'Ran 2 commands and read 1 file')
})

test('summary: max two clauses by priority, leftovers, thoughts only', () => {
  const w = (tone: Work['tone'], file?: string): Work => ({ seq: 0, id: '', tone, label: '', status: 'ok', at: 0, ...(file ? { file } : {}) })
  assert.equal(summarizeWorks([w('command'), w('command'), w('command'), ...Array(5).fill(w('read'))]), 'Ran 3 commands and read 5 files')
  assert.equal(summarizeWorks([w('command'), w('edit', 'a'), w('edit', 'a'), w('read'), w('search'), w('tool')]), 'Ran 1 command and changed 1 file, performed 3 other actions')
  assert.equal(summarizeWorks([w('thought')]), 'Thought'); assert.equal(summarizeWorks([w('thought'), w('thought')]), 'Thought (×2)')
  assert.equal(summarizeWorks([w('web'), w('web'), w('tool')]), 'Searched the web 2 times and used 1 tool')
})

test('fold: a settled turn keeps only the final text, owner messages stay, the rest sits behind Worked for', () => {
  n = 0
  const t = buildTimeline([ev({ kind: 'note', text: 'Owner: go', from: 'owner' }), text('Plan: do it'), use('1', 'Bash', { command: 'a' }), res('1'), use('2', 'Bash', { command: 'b' }), res('2'), text('All done.'), done(), ev({ kind: 'status', state: 'idle' })])
  assert.deepEqual(kinds(t), ['row', 'fold', 'row', 'row'])
  const fold = t[1] as Extract<Item, { kind: 'fold' }>
  assert.equal(fold.label, 'Worked for 22s'); assert.deepEqual(kinds(fold.items), ['row', 'group'])
  assert.equal((t[2] as Extract<Item, { kind: 'row' }>).row.kind, 'text')
  // a failed turn, or one with no work, is not folded
  n = 0
  assert.ok(!kinds(buildTimeline([use('1', 'Bash', { command: 'a' }), res('1'), text('x'), done(5, 'error_max_turns')])).includes('fold'))
  assert.ok(!kinds(buildTimeline([text('hi'), done()])).includes('fold'))
})

test('live: the trailing run while running is one live row on the running call; a cut-off call is stopped when nothing runs', () => {
  n = 0
  const evs = [text('go'), use('1', 'Bash', { command: 'a' }), res('1'), ev({ kind: 'thinking', text: 'hmm' }), use('2', 'Bash', { command: 'sleep 9' })]
  const live = buildTimeline(evs, { live: true })
  assert.deepEqual(kinds(live), ['row', 'live'])
  const l = live[1] as Extract<Item, { kind: 'live' }>
  assert.equal(l.latest.id, '2'); assert.equal(l.latest.status, 'running'); assert.equal(l.works.length, 3); assert.equal(l.thought, 'hmm')
  const cold = buildTimeline(evs, { live: false })
  assert.ok(!kinds(cold).includes('live')); assert.equal(works(cold[1]!).at(-1)!.status, 'stopped')
})

test('thoughts: label is the one-line text, grouped with tools, alone they are Thought', () => {
  n = 0
  const t = buildTimeline([ev({ kind: 'thinking', text: 'First line\n\nsecond **bold**' }), use('1', 'Read', { file_path: 'a' }), res('1')])
  const g = t[0] as Extract<Item, { kind: 'group' }>
  assert.equal(g.label, 'Read 1 file'); assert.equal(g.works[0]!.label, 'First line second bold'); assert.equal(g.works[0]!.text, 'First line\n\nsecond **bold**')
  n = 0
  assert.equal((buildTimeline([ev({ kind: 'thinking', text: 'a' }), ev({ kind: 'thinking', text: 'b' })])[0] as Extract<Item, { kind: 'group' }>).label, 'Thought (×2)')
})

test('subagents: calls made inside a Task card nest under it (by parent id, else by type); the card stays out of groups', () => {
  n = 0
  const t = buildTimeline([
    use('T', 'Task', { subagent_type: 'reviewer', description: 'Review the diff' }),
    use('c1', 'Read', { file_path: 'a' }, { agent: 'reviewer', parent: 'T' }), res('c1'),
    use('c2', 'Bash', { command: 'git diff' }, { agent: 'reviewer' }), res('c2'), // an older log: no parent id
    ev({ kind: 'thinking', text: 'checking', agent: 'reviewer', parent: 'T' }),
    res('T', 'LGTM'),
    use('x', 'Bash', { command: 'ls' }), res('x'),
  ])
  assert.deepEqual(kinds(t), ['work', 'work'])
  const card = (t[0] as Extract<Item, { kind: 'work' }>).w
  assert.equal(card.tone, 'agent'); assert.equal(card.label, 'Review the diff'); assert.equal(card.status, 'ok'); assert.equal(card.children!.length, 3)
  assert.equal(card.end, card.at + 6000)
})

type AgentsItem = Extract<Item, { kind: 'agents' }>
const task = (id: string, d: string) => use(id, 'Task', { subagent_type: 'general-purpose', description: d, prompt: `do ${d}` })

test('subagent group: parallel launches in one turn are one card; a lone subagent keeps its card', () => {
  n = 0
  const t = buildTimeline([task('A', 'Research A'), task('B', 'Research B'), res('A', 'done a'), res('B', 'done b'), text('both done'), done()])
  const g = t.find((x) => x.kind === 'fold') as Extract<Item, { kind: 'fold' }>
  const grp = g.items[0] as AgentsItem
  assert.equal(grp.kind, 'agents'); assert.equal(grp.label, '2 subagents'); assert.equal(grp.agents.length, 2); assert.equal(grp.status, 'all done'); assert.equal(grp.active, false)
  assert.equal(grp.end, grp.agents[1]!.end)
  n = 0
  const one = buildTimeline([task('A', 'Research A'), res('A', 'ok')])
  assert.deepEqual(kinds(one), ['work']); assert.equal((one[0] as Extract<Item, { kind: 'work' }>).w.tone, 'agent')
  n = 0 // a call between them splits the run: two cards, no group
  assert.deepEqual(kinds(buildTimeline([task('A', 'a'), res('A'), use('x', 'Bash', { command: 'ls' }), res('x'), task('B', 'b'), res('B')])), ['work', 'work', 'work'])
})

test('subagent group: status counts, and a running child keeps the group live and the turn unsettled', () => {
  n = 0
  const mix = buildTimeline([task('A', 'a'), task('B', 'b'), task('C', 'c'), task('D', 'd'), res('A', 'ok'), res('B', 'boom', true)], { live: true })
  const g = mix[0] as AgentsItem
  assert.equal(g.agents.length, 4); assert.equal(g.label, '4 subagents'); assert.equal(g.status, '1 done, 2 working, 1 failed'); assert.equal(g.active, true); assert.equal(g.failed, false); assert.equal(g.end, undefined)
  assert.deepEqual(kinds(mix), ['agents']) // no live row steals the cards, no fold
  assert.equal(summarizeAgents([{ status: 'stopped' }, { status: 'error' }] as Work[]), '1 failed, 1 stopped')
  n = 0 // all settled, one failed: red, with an end time
  const bad = buildTimeline([task('A', 'a'), task('B', 'b'), res('A'), res('B', 'x', true)])[0] as AgentsItem
  assert.equal(bad.active, false); assert.equal(bad.failed, true); assert.equal(bad.status, '1 done, 1 failed'); assert.notEqual(bad.end, undefined)
  n = 0 // a finished turn whose subagent never reported does not fold over it
  const open = buildTimeline([task('A', 'a'), task('B', 'b'), res('A'), text('waiting on B'), done()], { live: true })
  assert.ok(!kinds(open).includes('fold') || (open.find((x) => x.kind === 'fold') as Extract<Item, { kind: 'fold' }>).items.some((x) => x.kind === 'agents'))
})

test('approval: the pending call becomes an approval row at the foot', () => {
  n = 0
  const t = buildTimeline([use('1', 'Read', { file_path: 'a' }), res('1'), use('2', 'Bash', { command: 'rm -rf build' })], { approval: { title: 'Run a command', command: 'rm -rf build' } })
  assert.deepEqual(kinds(t), ['work', 'approval'])
})

test('duration text', () => { assert.equal(duration(42_000), '42s'); assert.equal(duration(185_000), '3m 05s'); assert.equal(duration(3_720_000), '1h 02m') })

const note = (t: string) => ev({ kind: 'note', text: t })

test('foldNotes: approval notes fold into their call, and edits split by auto-approval notes still group', () => {
  n = 0
  const t = buildTimeline([
    use('w', 'EnterWorktree', { name: 'greeting' }), note('Waiting for approval: EnterWorktree'), note('Approved: EnterWorktree'), res('w'),
    note('Ships as a branch only (nothing is pushed): not a task branch.'), text('now editing'),
    note('Auto-approved by Coder: Write a.ts (Editing src/a.ts) \u2014 inside the worktree'), use('1', 'Write', { file_path: 'a.ts', content: 'x' }), res('1'),
    note('Auto-approved by Coder: Write b.ts (Editing src/b.ts) \u2014 inside the worktree'), use('2', 'Write', { file_path: 'b.ts', content: 'y' }), res('2'),
  ])
  assert.deepEqual(kinds(t), ['work', 'row', 'group'], 'no note rows left; the two edits are one group')
  const wt = (t[0] as Extract<Item, { kind: 'work' }>).w
  assert.equal(wt.label, 'Created worktree greeting')
  assert.deepEqual(wt.notes, ['Approved', 'Ships as a branch only (nothing is pushed): not a task branch.'])
  const g = t[2] as Extract<Item, { kind: 'group' }>
  assert.equal(g.label, 'Changed 2 files')
  assert.deepEqual(g.works.map((x) => x.notes), [['Auto-approved by Coder: inside the worktree'], ['Auto-approved by Coder: inside the worktree']])
})

test('foldNotes: a note with no call to belong to stays a row; the input rows are not mutated', () => {
  n = 0
  const rows = [{ kind: 'note' as const, seq: 1, text: 'Approved: Bash' }, { kind: 'tool' as const, seq: 2, id: 'a', name: 'Read', summary: '', status: 'ok' as const }]
  const out = foldNotes(rows)
  assert.equal(out.length, 2)
  assert.equal((rows[1] as { notes?: unknown }).notes, undefined)
})

test('Skip permissions notes fold into their calls, live or settled: 60 steps are 60 lines, not 120, and a Grep is not an Edit', () => {
  n = 0
  const evs: CodeEvent[] = []
  for (let i = 0; i < 60; i++) {
    const [name, input] = i % 3 === 0 ? ['Write', { file_path: `src/m${i}.ts`, content: 'x' }] as const : i % 3 === 1 ? ['Read', { file_path: 'src/index.ts' }] as const : ['Grep', { pattern: `x${i}`, path: '/r' }] as const
    evs.push(use(`t${i}`, name, input), note(i % 3 === 2 ? 'Skip permissions: Edit r (Searching)' : `Skip permissions: ${name} m${i}.ts (Editing src/m${i}.ts)`), res(`t${i}`))
  }
  const live = buildTimeline(evs, { live: true })
  assert.ok(!live.some((x) => x.kind === 'row'), 'no audit row is left between the work rows')
  const all = live.flatMap((x) => (x.kind === 'group' || x.kind === 'live' ? x.works : x.kind === 'work' ? [x.w] : []))
  assert.equal(all.length, 60)
  assert.ok(all.every((w) => w.audit?.length === 1), 'each call carries its own audit line (the tooltip), none of them is a visible note')
  assert.ok(all.every((w) => !w.notes))
  assert.match(all[2]!.audit![0]!, /^Skip permissions \u00b7 /)
  assert.equal(all[2]!.tone, 'search', 'the Grep stays a search whatever the note said')
  const settled = buildTimeline([...evs, text('Done.'), done()])
  assert.deepEqual(kinds(settled), ['fold', 'row', 'changes', 'row'], 'the 20 Writes are summed in a Changes card above the turn end')
})

test('Skip permissions note far from any call is dropped, not drawn; "approved <Tool>" only folds into that tool', () => {
  n = 0
  const lone = foldNotes([{ kind: 'note', seq: 1, text: 'Skip permissions: Read a.ts (Reading a.ts)' }, { kind: 'text', seq: 2, text: 'a' }, { kind: 'text', seq: 3, text: 'b' }, { kind: 'text', seq: 4, text: 'c' }, { kind: 'text', seq: 5, text: 'd' }, { kind: 'tool', seq: 6, id: 'x', name: 'Read', summary: '', status: 'ok' }])
  assert.equal(lone.filter((r) => r.kind === 'note').length, 0)
  assert.equal(lone.length, 5)
  const named = foldNotes([{ kind: 'tool', seq: 1, id: 'a', name: 'Read', summary: '', status: 'ok' }, { kind: 'tool', seq: 2, id: 'b', name: 'Bash', summary: '', status: 'ok' }, { kind: 'note', seq: 3, text: 'Skip permissions: approved Read' }])
  assert.equal(named.length, 2)
  assert.deepEqual([(named[0] as { audit?: string[] }).audit?.length, (named[1] as { audit?: string[] }).audit], [1, undefined])
})

test('an orchestrating session: hundreds of auto-approval notes from subagent calls (no tool row, or a few far away) draw no row at all; other notes stay', () => {
  n = 0
  const evs: CodeEvent[] = []
  for (let i = 0; i < 300; i++) evs.push(note(i % 4 === 0 ? 'Skip permissions: Run 5 commands: python3, sed, sed (`cd /x/feature-cut/packages/server`)' : i % 4 === 1 ? 'Skip permissions: approved Bash' : i % 4 === 2 ? 'Approved at start: push the task branch (git push)' : 'Auto-approved by Coder: Bash ls \u2014 inside the worktree'))
  const none = buildTimeline([...evs, text('Working on it.')], { live: true })
  assert.deepEqual(kinds(none), ['row'], 'only the assistant text is drawn')
  const some = buildTimeline([use('a', 'Read', { file_path: 'a.ts' }), res('a'), ...evs, note('Switched to a smaller model for this turn'), text('Done.')])
  assert.equal(some.flatMap((x) => (x.kind === 'row' && x.row.kind === 'note' ? [x.row.text] : [])).join('|'), 'Switched to a smaller model for this turn','a different note is still drawn')
})

test('a running subagent card stays at the foot of the transcript; finished, it settles where it started', () => {
  n = 0
  const task = (id: string, d: string) => use(id, 'Task', { description: d, prompt: 'p', subagent_type: 'general' })
  const base = [text('Starting.'), task('A', 'Audit'), use('r', 'Read', { file_path: 'a.ts' }), res('r'), text('Waiting on the helper.')]
  const live = buildTimeline(base, { live: true })
  assert.equal(live.at(-1)!.kind, 'work', 'the running card is the last item, after the later text')
  assert.equal((live.at(-1) as Extract<Item, { kind: 'work' }>).w.tone, 'agent')
  assert.equal(live.filter((x) => x.kind === 'row').length, 2, 'the rows keep their order')
  n = 0
  const group = buildTimeline([text('Go.'), task('A', 'a'), task('B', 'b'), res('A'), text('later')], { live: true })
  assert.deepEqual(kinds(group), ['row', 'row', 'agents'], 'a group with one still running moves as one card')
  n = 0
  const done = buildTimeline([...base.slice(0, 4), res('A'), text('Waiting on the helper.')], { live: true })
  assert.equal(done.findIndex((x) => x.kind === 'work' && (x as Extract<Item, { kind: 'work' }>).w.tone === 'agent'), 1, 'finished: back in place, after the first text')
  assert.deepEqual(agentsLast([]), [])
})

test('long file names are cut in the middle (the end and extension stay), the whole path is kept for the tooltip', () => {
  n = 0
  const long = `src/${'a'.repeat(90)}-very-long-file-name-here.ts`
  const t = buildTimeline([use('1', 'Write', { file_path: long, content: 'x' }), res('1')])
  const w = works(t[0]!)[0]!
  assert.ok(w.label.length < 60 && w.label.startsWith('Edited a') && w.label.endsWith('here.ts') && w.label.includes('\u2026'))
  assert.equal(w.file, long)
  assert.equal(mid('short.ts'), 'short.ts')
})

test('a cut output keeps the server count; a plain one has none', () => {
  n = 0
  const t = buildTimeline([use('1', 'Bash', { command: 'cat big.log' }), ev({ kind: 'tool_result', toolUseId: '1', tail: 'line 3990\nline 3991', isError: false, cut: 3990 }), use('2', 'Bash', { command: 'ls' }), res('2', 'a')])
  const [a, b] = works(t[0]!)
  assert.equal(a!.cut, 3990); assert.equal(b!.cut, undefined)
})

test('subagent text files under its card, never the main thread (foreground, background, interleaved)', () => {
  n = 0
  const agent = (id: string, t: string) => use(id, 'Agent', { subagent_type: t, description: `do ${t}`, run_in_background: true })
  const sub = (parent: string, agentName: string, t: string) => ev({ kind: 'text', text: t, agent: agentName, parent })
  const t = buildTimeline([
    agent('a1', 'alpha'), agent('a2', 'beta'),
    res('a1', 'Async agent launched'), res('a2', 'Async agent launched'),
    text('main reply'),
    sub('a1', 'alpha', 'alpha says'), sub('a2', 'beta', 'beta says'), use('c1', 'Read', { file_path: 'x' }, { agent: 'alpha', parent: 'a1' }), sub('a1', 'alpha', 'alpha again'),
  ], { live: true })
  const rows = t.flatMap((i) => (i.kind === 'row' && i.row.kind === 'text' ? [i.row.text] : []))
  assert.deepEqual(rows, ['main reply'])
  const cards = t.flatMap((i) => (i.kind === 'agents' ? i.agents : i.kind === 'work' && i.w.tone === 'agent' ? [i.w] : []))
  assert.equal(cards.length, 2)
  assert.deepEqual(cards.find((c) => c.id === 'a1')!.children!.map((c) => c.text ?? c.label).filter(Boolean).slice(0, 1), ['alpha says'])
  assert.equal(cards.find((c) => c.id === 'a1')!.children!.length, 3)
  assert.equal(cards.find((c) => c.id === 'a2')!.children!.length, 1)
})

test('runningLabel names what it counts', async () => {
  const { runningLabel } = await import('../renderer/src/plugins/claude-code/tab/claude')
  assert.equal(runningLabel([{ kind: 'local_agent' }, { kind: 'local_agent' }, { kind: 'local_bash' }]), '2 agents, 1 shell running')
  assert.equal(runningLabel([{}]), '1 task running')
  assert.equal(runningLabel([{ kind: 'local_bash' }, {}]), '1 shell, 1 other running')
})

test('a background agent stays running after its launch result and ends with its task_end', () => {
  n = 0
  const call = use('bg', 'Agent', { subagent_type: 'alpha', description: 'do alpha', run_in_background: true })
  const launched = res('bg', 'Async agent launched successfully. agentId: x')
  const card = (t: Item[]) => t.flatMap((i) => (i.kind === 'work' ? [i.w] : i.kind === 'agents' ? i.agents : [])).find((w) => w.id === 'bg')!
  assert.equal(card(buildTimeline([call, launched], { live: true })).status, 'running')
  assert.equal(card(buildTimeline([call, launched, text('later')], { live: true })).status, 'running')
  const end = (status: string, summary: string) => ev({ kind: 'task_end', toolUseId: 'bg', status, summary })
  const ok = card(buildTimeline([call, launched, end('completed', 'found 3 bugs')], { live: true }))
  assert.equal(ok.status, 'ok'); assert.match(ok.output ?? '', /found 3 bugs/)
  assert.equal(card(buildTimeline([call, launched, end('failed', 'boom')], { live: true })).status, 'error')
  // a foreground agent still settles on its own result
  assert.equal(card(buildTimeline([use('bg', 'Agent', { subagent_type: 'a', description: 'd' }), res('bg', 'done')], { live: true })).status, 'ok')
})

// Recorded shapes (trimmed from a live session): run_in_background is not in the input (it is the default), the result is "Async agent launched successfully", and an input over 2 KB used to be stored as a cut JSON string.
test('background agents with no run_in_background in the input stay live between turns, and survive a reload', () => {
  n = 0
  const a = use('a', 'Agent', { description: 'Fix context ring UI', model: 'sonnet', prompt: 'x' })
  const b = use('b', 'Agent', '{"description":"Pin queued messages at bottom","model":"sonnet","prompt":"Repo: Boathouse (pnpm mono...')
  const launch = (id: string) => res(id, 'Async agent launched successfully. (This tool result is internal metadata)\nagentId: ab3f5b0a751534c95\nThe agent is working in the background.')
  const evs = [a, launch('a'), b, launch('b'), done()]
  const cards = (t: Item[], id?: string) => t.flatMap((i) => (i.kind === 'work' ? [i.w] : i.kind === 'agents' ? i.agents : [])).filter((w) => !id || w.id === id)
  // The turn is over, the session process still open: both are running, with their descriptions.
  const idle = buildTimeline(evs, { live: false, open: true })
  assert.deepEqual(cards(idle).map((w) => [w.label, w.status]), [['Fix context ring UI', 'running'], ['Pin queued messages at bottom', 'running']])
  assert.equal(runningAgents(evs, false, true).length, 2)
  // The session closed: nothing is running any more.
  assert.equal(cards(buildTimeline(evs, { live: false, open: false })).every((w) => w.status === 'stopped'), true)
  assert.equal(runningAgents(evs, false, false).length, 0)
  // One finishes (task_end), the other fails; the same events rebuild the same state.
  const fin = [...evs, ev({ kind: 'task_end', toolUseId: 'a', status: 'completed', summary: 'Done: ring fixed' })]
  const t = buildTimeline(fin, { live: false, open: true })
  assert.equal(cards(t, 'a')[0]!.status, 'ok'); assert.match(cards(t, 'a')[0]!.output ?? '', /ring fixed/); assert.equal(cards(t, 'b')[0]!.status, 'running')
  assert.deepEqual(runningAgents(fin, false, true).map((r) => r.id), ['b'])
  assert.equal(runningAgents([...fin, ev({ kind: 'task_end', toolUseId: 'b', status: 'failed', summary: 'boom' })], false, true).length, 0)
})

// Failure modes of the "N agents running" pill. Shapes are the real ones: Agent tool_use, "Async agent launched" result, task_end from task_notification, result per turn, status and brief notes.
const launchText = 'Async agent launched successfully. (This tool result is internal metadata)\nagentId: a1\nThe agent is working in the background.'
const bg = (id: string) => [use(id, 'Agent', { description: id, prompt: 'x' }), res(id, launchText)]
const ids = (evs: CodeEvent[], live: boolean, open: boolean) => runningAgents(evs, live, open).map((r) => r.id)

test('agents count: 2 launched, 1 ends -> 1; the other ends -> 0', () => {
  n = 0
  const evs = [...bg('a'), ...bg('b'), done()]
  assert.deepEqual(ids(evs, false, true), ['a', 'b'])
  const one = [...evs, ev({ kind: 'task_end', toolUseId: 'a', status: 'completed', summary: '' })]
  assert.deepEqual(ids(one, false, true), ['b'])
  assert.deepEqual(ids([...one, ev({ kind: 'task_end', toolUseId: 'b', status: 'stopped', summary: '' })], false, true), [])
})

test('agents count: a task_end that lands before the launch result still settles the agent', () => {
  n = 0
  const evs = [use('a', 'Agent', { description: 'a' }), ev({ kind: 'task_end', toolUseId: 'a', status: 'completed', summary: 'ok' }), res('a', launchText)]
  assert.deepEqual(ids(evs, false, true), [])
})

test('agents count: a foreground agent cut off by Stop does not come back when the next turn starts', () => {
  n = 0
  const evs = [use('fg', 'Agent', { description: 'fg' }), ev({ kind: 'result', costUsd: 0, turns: 0, durationMs: 0, subtype: 'error_during_execution', stopped: true }), ev({ kind: 'status', state: 'running' }), use('x', 'Bash', { command: 'ls' })]
  assert.deepEqual(ids(evs, true, true), [])
  assert.deepEqual(ids([evs[0]!], true, true), ['fg'], 'still running within its own turn')
})

test('agents count: background agents of a dead process (stopped, failed, resumed with a brief, restart note) are not counted after a resume', () => {
  for (const mk of [() => ev({ kind: 'status', state: 'stopped' }), () => ev({ kind: 'status', state: 'failed' }), () => ev({ kind: 'note', text: 'Owner: Continue.', from: 'owner', first: true }), () => ev({ kind: 'note', text: 'Server restarted; Resume continues it' })]) {
    n = 0
    const old = bg('old'), end = done(), mark = mk()
    const evs = [...old, end, mark, ev({ kind: 'status', state: 'running' }), ...bg('new')]
    assert.deepEqual(ids(evs, true, true), ['new'], JSON.stringify(mark))
    const t = buildTimeline(evs, { live: true, open: true }).flatMap((i) => (i.kind === 'work' ? [i.w] : i.kind === 'agents' ? i.agents : []))
    assert.deepEqual(t.filter((w) => w.status === 'running').map((w) => w.id), ['new'], 'the transcript cards agree with the pill')
  }
})

test('agents count: replaying the same events (SSE resume) does not double count', () => {
  n = 0
  const evs = [...bg('a'), ...bg('b')]
  assert.equal(runningAgents(evs, false, true).length, 2)
  assert.equal(runningAgents([...evs], false, true).length, 2)
})

test('agents count: nested subagent calls and the parent\'s own tool calls are not agents', () => {
  n = 0
  const evs = [use('p', 'Agent', { description: 'p' }), use('c', 'Agent', { description: 'c' }, { agent: 'general-purpose', parent: 'p' }), use('b', 'Bash', { command: 'ls' }), use('r', 'Read', { file_path: '/x' })]
  assert.deepEqual(ids(evs, true, true), ['p'])
})

test('agents count: a foreground agent whose report mentions "running in the background" is not a background launch', () => {
  n = 0
  const evs = [use('fg', 'Agent', { description: 'fg' }), res('fg', 'Started the dev server, it is running in the background on :5173.'), done()]
  assert.deepEqual(ids(evs, false, true), [])
})

test('agents count: idle with no background tasks reads 0', () => {
  n = 0
  assert.deepEqual(ids([use('fg', 'Agent', { description: 'fg' }), res('fg', 'done'), done()], false, true), [])
  assert.deepEqual(ids([use('fg', 'Agent', { description: 'fg' }), done()], false, true), [], 'no result, turn over, idle')
})

test('foregroundWait: a queued message waits only on foreground agents still running', () => {
  n = 0
  const fg = (id: string) => use(id, 'Agent', { description: id, prompt: 'x' }) // no launch result: it runs until its own result
  const bg = (id: string) => [use(id, 'Agent', { description: id, prompt: 'x' }), res(id, 'Async agent launched successfully.\nThe agent is working in the background.')]
  const three = [fg('a'), fg('b'), fg('c')]
  const on = { queued: true, live: true, open: true }
  assert.equal(foregroundWait(three, on), 3)
  assert.equal(foregroundWait(three, { ...on, queued: false }), 0) // nothing queued: no hint
  assert.equal(foregroundWait([...bg('x'), ...bg('y')], on), 0) // background ones do not hold delivery
  assert.equal(foregroundWait([...three, res('a'), res('b'), res('c')], on), 0) // all returned
  assert.equal(foregroundWait([...three, res('a')], on), 2)
  assert.equal(foregroundWait([...three, done()], on), 0) // the turn ended: they died with it
  assert.equal(agentCount(1), '1 agent'); assert.equal(agentCount(3), '3 agents')
})

test('dividers: compaction, /clear and handoff notes become divider rows; a stopped turn keeps its prompt for Retry', async () => {
  const { buildRows } = await import('../renderer/src/plugins/claude-code/tab/model')
  n = 0
  const rows = buildRows([
    ev({ kind: 'note', text: 'Owner: fix it', from: 'owner', first: true }),
    ev({ kind: 'note', text: 'Conversation compacted (auto): 300000 → 40000 tokens' }),
    ev({ kind: 'note', text: 'Context cleared. The next message starts a fresh conversation in this same session.' }),
    ev({ kind: 'result', costUsd: 0, turns: 1, durationMs: 1, subtype: 'success', stopped: true }),
  ], {})
  const d = rows.filter((r) => r.kind === 'divider') as { text: string; detail?: string }[]
  assert.deepEqual(d.map((x) => x.text), ['Context compacted', 'New session'])
  assert.equal(d[0]!.detail, '300k → 40k tokens')
  assert.equal((rows.find((r) => r.kind === 'turn') as { retry?: string }).retry, 'fix it')
})
