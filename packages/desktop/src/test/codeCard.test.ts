import type { CodeCardData, CodePhase } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PopOutProvider } from '../renderer/src/context'
import { cardModel, detailShown, discardNote, factsLine, PHASE_VOCAB, phaseOfCard, summaryExcerpt } from '../renderer/src/plugins/claude-code/cardModel'
import { parsePatch } from '../renderer/src/plugins/claude-code/diffModel'
import { renderers } from '../renderer/src/plugins/claude-code/widgets'

const PR = { url: 'https://github.com/o/r/pull/7', number: 7, state: 'open' as const, draft: false, checks: 'passed' as const, verifiedAt: 1 }
const card = (over: Partial<CodeCardData> = {}): CodeCardData => ({ sessionId: 's1', title: 'Add greeting', repo: 'api', branch: 'cc/greet', state: 'idle', live: false, files: [], filesCount: 0, costUsd: 0.5, turns: 3, startedAt: 1000, ...over })
const ready = (over: Partial<CodeCardData> = {}) => card({ phase: 'ready', commitsAhead: 3, filesChanged: 5, insertions: 120, deletions: 14, pushed: true, dirty: false, message: 'Added greet().', reviewOn: 'pr', pr: PR, ...over })
const ids = (m: ReturnType<typeof cardModel>) => m.actions.map((a) => a.id)

test('cardModel: every phase has one chip word, at most one primary action, and only its own sections', () => {
  const run = cardModel(card({ phase: 'running', state: 'running', live: true, step: 'Editing a.ts' }))
  assert.deepEqual([run.chip.label, ids(run), run.clock, run.steer, run.step], ['Running', ['open', 'stop'], true, true, 'Editing a.ts'])
  assert.equal(run.actions.some((a) => a.primary), false) // Open and Stop are plain buttons; it is not styled as the call to action
  assert.deepEqual(run.menu.map((x) => x.id), ['log'])

  const appr = cardModel(card({ phase: 'needs_you', state: 'waiting', live: true, waiting: { kind: 'approval', approvalId: 'a1', title: 'Run npm test?', detail: 'npm test\nsecond\nthird' } }))
  assert.deepEqual([appr.chip.label, ids(appr), appr.actions.filter((a) => a.primary).map((a) => a.id)], ['Needs you', ['approve', 'deny', 'open'], ['approve']])
  assert.deepEqual(appr.wait, { title: 'Run npm test?', detail: 'npm test\nsecond\nthird' }) // a short command is shown whole: that is what Approve answers
  for (const kind of ['question', 'resume', undefined] as const) {
    const q = cardModel(card({ phase: 'needs_you', state: 'waiting', waiting: { kind, entryId: 'e1', title: 'Which branch?' } }))
    assert.deepEqual(ids(q), ['answer', 'open'], String(kind)) // one Answer (the chat card or the terminal), and Open for the terminal
  }

  const r = cardModel(ready())
  assert.deepEqual([r.chip.label, ids(r), r.pr?.number, r.prNote], ['Ready for review', ['open_pr'], 7, undefined])
  assert.equal(r.facts, '3 commits · 5 files · +120 −14 · pushed')
  assert.deepEqual(r.menu.map((x) => x.id), ['diff', 'log', 'refresh', 'discard'])
  assert.equal(r.summary?.text, 'Added greet().')

  const branch = cardModel(ready({ pr: undefined, reviewOn: 'local', pushed: false, prNote: 'No remote: work is on branch cc/greet only.' }))
  assert.deepEqual([ids(branch), branch.prNote, branch.pr], [['open_diff'], 'No remote: work is on branch cc/greet only.', undefined])
  assert.deepEqual(branch.menu.map((x) => x.id), ['log', 'refresh', 'discard']) // Diff is the primary here: no duplicate in the menu
  assert.equal(cardModel(ready({ pr: undefined, prNote: undefined, reviewOn: 'branch' })).prNote, 'Pushed to cc/greet. No pull request was opened.')

  const nc = cardModel(card({ phase: 'no_changes', message: 'Nothing needed changing.' }))
  assert.deepEqual([nc.chip.label, ids(nc), nc.menu.length, nc.summary?.text, nc.facts], ['Finished without changes', [], 0, 'Nothing needed changing.', undefined])

  const f = cardModel(card({ phase: 'failed', state: 'failed', error: 'Claude exited with code 1' }))
  assert.deepEqual([f.chip.label, f.error, ids(f), f.actions[0]!.primary], ['Failed', 'Claude exited with code 1', ['resume'], true])
  const st = cardModel(card({ phase: 'stopped', state: 'stopped' }))
  assert.deepEqual([st.chip.label, ids(st)], ['Stopped', ['resume']])

  const merged = cardModel(card({ phase: 'done', pr: { ...PR, state: 'merged' } }))
  assert.deepEqual([merged.chip.label, merged.doneLine, ids(merged), merged.menu.length, merged.facts, merged.summary], ['Done', 'PR #7 merged', [], 0, undefined, undefined])
  assert.equal(cardModel(card({ phase: 'done', pr: { ...PR, state: 'closed' } })).doneLine, 'PR #7 closed')
  assert.equal(cardModel(card({ phase: 'done', discarded: true })).doneLine, 'Discarded')
  assert.equal(cardModel(card({ phase: 'done', mergedLocally: true })).doneLine, 'Merged locally')
  // never more than one primary, in any phase
  for (const p of Object.keys(PHASE_VOCAB) as CodePhase[]) assert.ok(cardModel(ready({ phase: p, waiting: { kind: 'approval', approvalId: 'x', title: 't' } })).actions.filter((a) => a.primary).length <= 1, p)
})

test('cardModel: a running card with no real step yet says Starting (chip and line agree)', () => {
  assert.equal(cardModel(card({ phase: 'running', state: 'running', live: true, step: 'Starting' })).chip.label, 'Starting')
  assert.equal(cardModel(card({ phase: 'running', state: 'running', live: true })).chip.label, 'Starting')
  assert.equal(cardModel(card({ phase: 'running', state: 'running', live: true, step: 'Reading' })).chip.label, 'Running')
})

test('cardModel: cost and turns only in Dev mode; the clock only while running', () => {
  assert.equal(cardModel(ready()).dev, undefined)
  assert.deepEqual(cardModel(ready(), { dev: true }).dev, { costUsd: 0.5, turns: 3 })
  assert.equal(cardModel(ready()).clock, false)
  assert.equal(cardModel(card({ phase: 'running', state: 'running', live: false })).steer, false) // a queued task has nothing to type into
})

test('phaseOfCard: stored phase wins; an older card derives one from state and facts', () => {
  assert.equal(phaseOfCard(card({ phase: 'done', state: 'running' })), 'done')
  assert.equal(phaseOfCard(card({ state: 'running', live: true })), 'running')
  assert.equal(phaseOfCard(card({ state: 'queued' })), 'running')
  assert.equal(phaseOfCard(card({ state: 'waiting' })), 'needs_you')
  assert.equal(phaseOfCard(card({ state: 'failed' })), 'failed')
  assert.equal(phaseOfCard(card({ state: 'stopped' })), 'stopped')
  assert.equal(phaseOfCard(card({ state: 'idle', commitsAhead: 2 })), 'ready')
  assert.equal(phaseOfCard(card({ state: 'idle', commitsAhead: 0, dirty: false })), 'no_changes')
  assert.equal(phaseOfCard(card({ state: 'idle', filesCount: 2 })), 'ready') // no facts yet: edited files say it changed
  assert.equal(phaseOfCard(card({ state: 'idle', pr: { ...PR, state: 'merged' } })), 'done')
})

test('one vocabulary: the table covers every phase and the words are the owner-agreed ones', () => {
  assert.deepEqual(Object.values(PHASE_VOCAB).map((v) => v.label), ['Running', 'Needs you', 'Ready for review', 'Finished without changes', 'Failed', 'Stopped', 'Done'])
})

test('factsLine: measured numbers only, singular and plural, partial facts', () => {
  assert.equal(factsLine({ commitsAhead: 1, filesChanged: 1, insertions: 2, deletions: 0, pushed: false, dirty: true }), '1 commit · 1 file · +2 −0 · not pushed · uncommitted changes')
  assert.equal(factsLine({ commitsAhead: 0 }), '0 commits')
  assert.equal(factsLine({}), undefined)
})

test('summaryExcerpt: plain text, cut at a word near 600 characters, never markup', () => {
  assert.equal(summaryExcerpt(undefined), undefined)
  assert.equal(summaryExcerpt('  '), undefined)
  assert.deepEqual(summaryExcerpt('## Done\n\n- **added** `greet()`\n- [docs](https://x.y)'), { text: 'Done\n\n• added greet()\n• docs', more: false })
  const long = summaryExcerpt('word '.repeat(300))!
  assert.equal(long.more, true)
  assert.ok(long.text.length <= 601 && long.text.endsWith('…') && !long.text.endsWith(' …'))
})

test('discardNote says what is kept', () => {
  assert.match(discardNote({ dirty: false, commitsAhead: 0, pushed: true, branch: 'b' }), /removes its worktree and branch/)
  assert.match(discardNote({ dirty: true, commitsAhead: 0, pushed: true, branch: 'b' }), /Kept, not deleted: the uncommitted changes/)
  assert.match(discardNote({ dirty: false, commitsAhead: 2, pushed: false, branch: 'cc/x' }), /2 unpushed commits on cc\/x/)
  assert.match(discardNote({ dirty: true, commitsAhead: 1, pushed: false, branch: 'cc/x' }), /uncommitted changes in the worktree and 1 unpushed commit on cc\/x/)
})

const html = (d: CodeCardData) => renderToStaticMarkup(createElement(PopOutProvider, { subscribeCanvas: () => () => {}, children: createElement(renderers['claude-code.session']!, { data: d, state: 'done', createdAt: 1, act: async () => true }) }))

test('card render: each phase draws its own sections; markup in worker text stays text', () => {
  const evil = '<img src=x onerror=alert(1)> <script>1</script> **bold**'
  const r = html(ready({ message: evil, title: '<b>t</b>' }))
  assert.doesNotMatch(r, /<img|<script|<b>t/)
  assert.match(r, /Measured/)
  assert.match(r, /3 commits · 5 files · \+120 −14 · pushed/)
  assert.match(r, /Worker&#x27;s summary|Worker's summary/)
  assert.match(r, />Open PR</)
  assert.match(r, /checks passed/)
  assert.doesNotMatch(r, /Tell it something|>Stop</)
  const run = html(card({ phase: 'running', state: 'running', live: true, step: 'Reading' }))
  assert.match(run, /Tell it something/)
  assert.match(run, />Stop</)
  assert.doesNotMatch(run, /Measured|Open PR/)
  const need = html(card({ phase: 'needs_you', state: 'waiting', waiting: { kind: 'approval', approvalId: 'a', title: 'Run rm?', detail: 'rm -rf x' } }))
  assert.match(need, />Approve</)
  assert.match(need, />Deny</)
  assert.match(need, /rm -rf x/)
  const done = html(card({ phase: 'done', pr: { ...PR, state: 'merged' }, message: 'secret summary', commitsAhead: 3 }))
  assert.match(done, /PR #7 merged/)
  assert.doesNotMatch(done, /secret summary|Measured|<button/)
  const fail = html(card({ phase: 'failed', state: 'failed', error: 'boom' }))
  assert.match(fail, /boom/)
  assert.match(fail, />Resume</)
  const nc = html(card({ phase: 'no_changes', message: 'Looked, nothing to do.' }))
  assert.match(nc, /Looked, nothing to do\./)
  assert.doesNotMatch(nc, /<button/)
})

test('parsePatch: headers dropped, hunks and +/- typed, counts and the line cap', () => {
  const p = parsePatch('diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n\\ No newline at end of file\n')
  assert.deepEqual(p.lines.map((l) => l.kind), ['hunk', 'ctx', 'del', 'add', 'meta'])
  assert.deepEqual([p.add, p.del, p.cut], [1, 1, false])
  assert.equal(p.lines[2]!.text, 'b')
  const big = parsePatch(`@@ -1 +1 @@\n${'+x\n'.repeat(5000)}`, 100)
  assert.deepEqual([big.lines.length, big.add, big.cut], [100, 5000, true])
  assert.deepEqual(parsePatch(undefined), { lines: [], add: 0, del: 0, cut: false })
  assert.equal(parsePatch('+++ b/x\n@@ -0,0 +1 @@\n+++ not a header, a line starting with ++').lines.at(-1)!.kind, 'add') // inside a hunk, "+++" is code
})

test('cardModel: editsAuto adds one muted line in running, needs-you and ready only', () => {
  const L = 'Edits are approved automatically'
  assert.equal(cardModel(card({ phase: 'running', state: 'running', live: true, editsAuto: true })).editsLine, L)
  assert.equal(cardModel(card({ phase: 'needs_you', state: 'waiting', waiting: { title: 't' }, editsAuto: true })).editsLine, L)
  assert.equal(cardModel(ready({ editsAuto: true })).editsLine, L)
  for (const phase of ['no_changes', 'failed', 'stopped', 'done'] as const) assert.equal(cardModel(card({ phase, editsAuto: true })).editsLine, undefined, phase)
  assert.equal(cardModel(card({ phase: 'running', state: 'running', live: true })).editsLine, undefined)
})

const waitCard = (w: Partial<NonNullable<CodeCardData['waiting']>>): CodeCardData => ({ sessionId: 's', title: 't', repo: 'r', state: 'waiting', live: true, files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: 1, phase: 'needs_you', waiting: { kind: 'approval', approvalId: 'a', title: 'Claude Code: Bash', ...w } } as CodeCardData)
test('session card: Approve only when the whole command is on the card; otherwise Open leads and says why', () => {
  const ids = (d: CodeCardData) => cardModel(d).actions.map((a) => a.id + (a.primary ? '*' : ''))
  assert.deepEqual(ids(waitCard({ detail: 'In /repo\nnpm test' })), ['approve*', 'deny', 'open'])
  for (const w of [{ detail: 'x'.repeat(300) }, { detail: 'a\nb\nc\nd\ne' }, { detail: 'echo ok\u202e; rm -rf x' }, { detail: 'echo ok', detailCut: true as const }, { detail: 'echo\u{E0041}' }, { detail: 'git clone https://\u0456github.com/x' }, { detail: 'echo e\u0301' }, { detail: 'echo \uFE0F' }, { detail: 'echo\u034Fx' }, { detail: 'echo\u180Ex' }, { detail: 'echo \u2800' }, { detail: 'echo\u0085x' }, { detail: 'echo\u0007x' }, { detail: 'a\rb' }]) {
    const m = cardModel(waitCard(w))
    assert.deepEqual(ids(waitCard(w)), ['open*', 'deny'], JSON.stringify(w).slice(0, 40))
    assert.match(m.wait!.note!, /Open the session/)
  }
  assert.ok(cardModel(waitCard({ detail: 'echo\u202eok' })).wait!.detail!.includes('‹U+202E›')) // hidden characters are shown, not drawn
  assert.equal(detailShown({ detail: 'ls' }), true)
})

test('session card: a session-start ask has no command, so it keeps Approve however long its wording is; a command tool does not', () => {
  const ids = (d: CodeCardData) => cardModel(d).actions.map((a) => a.id)
  const long = 'Boathouse asks you before each command, but cannot prove every path is gated. '.repeat(4) + '— Allow?'
  assert.deepEqual(ids(waitCard({ toolName: 'mcp__cursor__start_session', detail: long })), ['approve', 'deny', 'open'])
  assert.deepEqual(ids(waitCard({ toolName: 'Bash', detail: long })), ['open', 'deny'])
  assert.deepEqual(ids(waitCard({ toolName: 'mcp__cursor__start_session_evil', detail: long })), ['open', 'deny'])
})

test('session card: the rule runs on the raw command; derived Steps lines in detail do not cost Approve, but a command with many lines still does', () => {
  const w = (o: Partial<NonNullable<CodeCardData['waiting']>>) => cardModel(waitCard(o))
  const compound = w({ command: 'echo a && echo b', detail: 'In /repo\necho a && echo b\n\nSteps:\n1. echo a\n2. echo b' })
  assert.deepEqual(compound.actions.map((a) => a.id), ['approve', 'deny', 'open'])
  assert.equal(compound.wait!.detail, 'echo a && echo b') // the command itself, not the derived lines
  const many = w({ command: 'echo hi\n\nSteps:\n1. x\n2. y', detail: 'In /repo\necho hi' })
  assert.deepEqual(many.actions.map((a) => a.id), ['open', 'deny']) // the command's own lines count
})
