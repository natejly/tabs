import assert from 'node:assert/strict'
import { test } from 'node:test'
import { menuStateOf } from '../renderer/src/lib/menuState'
import { stageInit, stageReset, stageDispatch, type StageItem, type StageState } from '../renderer/src/lib/stage'
import { registerTabKind } from '../renderer/src/lib/tabKinds'
import { frontSessionId } from '../renderer/src/plugins/claude-code/sessions/front'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }

// The real registrations (claude-code kind.tsx, PullsTab, IssuesTab, components/tabKinds.tsx) mirrored with stub views: this test pins what each kind answers.
const comp = (() => null) as never
for (const kind of ['code', 'codeview', 'pulls', 'issues', 'issue']) registerTabKind({ kind, scope: 'coding', icon: 'file', component: comp })
registerTabKind({ kind: 'pane', scope: (t) => (t.ref === 'Sessions' ? 'coding' : undefined), icon: 'panel', component: comp })
for (const kind of ['web', 'terminal']) registerTabKind({ kind, icon: 'file', component: comp })

const nav = { back: true, fwd: true }
const mk = (kind: string, ref: string): StageItem => ({ id: `${kind}:${ref}`, kind, ref, title: 't', botId: 'b' }) as StageItem
const front = (it: StageItem | null, shown = true): StageState => ({ ...stageInit, items: it ? [it] : [], current: it?.id ?? null, shown })

// Old answers, from the behaviour before GP-1: closeTarget (menuState.ts), the Cmd+Shift+J guard and bookmark guards in Stage.tsx (kind is code or codeview),
// the palette and currentSessionId answer (the ref for kind code, else none).
const cases: { name: string; it: StageItem | null; closeTarget: string; stageGuard: boolean; sid: string | null; scope: string; sessionFront: boolean }[] = [
  { name: 'code', it: mk('code', 's1'), closeTarget: 'thread', stageGuard: true, sid: 's1', scope: 'coding', sessionFront: true },
  { name: 'code term ref', it: mk('code', 'term:x'), closeTarget: 'thread', stageGuard: true, sid: 'term:x', scope: 'coding', sessionFront: true },
  { name: 'codeview', it: mk('codeview', 'v'), closeTarget: 'tab', stageGuard: true, sid: null, scope: 'coding', sessionFront: false },
  { name: 'pulls', it: mk('pulls', 'all'), closeTarget: 'tab', stageGuard: false, sid: null, scope: 'coding', sessionFront: false },
  { name: 'issues', it: mk('issues', 'all'), closeTarget: 'tab', stageGuard: false, sid: null, scope: 'coding', sessionFront: false },
  { name: 'issue', it: mk('issue', 'u'), closeTarget: 'tab', stageGuard: false, sid: null, scope: 'coding', sessionFront: false },
  { name: 'pane Sessions', it: mk('pane', 'Sessions'), closeTarget: 'tab', stageGuard: false, sid: null, scope: 'coding', sessionFront: false },
  { name: 'pane Details', it: mk('pane', 'Details'), closeTarget: 'tab', stageGuard: false, sid: null, scope: '', sessionFront: false },
  { name: 'web', it: mk('web', 'https://x.test'), closeTarget: 'tab', stageGuard: false, sid: null, scope: '', sessionFront: false },
  { name: 'terminal', it: mk('terminal', 'h'), closeTarget: 'tab', stageGuard: false, sid: null, scope: '', sessionFront: false },
  { name: 'no item', it: null, closeTarget: 'window', stageGuard: false, sid: null, scope: '', sessionFront: false },
]

for (const c of cases) {
  test(`menu state and old session answers: ${c.name}`, () => {
    const s = menuStateOf(front(c.it), false, false, nav)
    assert.equal(s.closeTarget, c.closeTarget)
    assert.equal(s.scope, c.scope)
    assert.equal(s.sessionFront, c.sessionFront)
    assert.equal(!!c.it && /^code(view)?$/.test(c.it.kind), c.stageGuard) // the guard Stage.tsx keeps (not moved)
    stageReset()
    if (c.it) stageDispatch({ t: 'open', item: { kind: c.it.kind, ref: c.it.ref, botId: 'b', title: 't' } })
    assert.equal(frontSessionId(), c.sid)
  })
}

test('a session tab current with the Stage hidden still counts as in front for the session chords, but is no scope', () => {
  const s = menuStateOf(front(mk('code', 's1'), false), false, false, nav)
  assert.equal(s.sessionFront, true)
  assert.equal(s.scope, '')
  assert.equal(s.closeTarget, 'window')
})

test('a pinned site in front is a page to the menu bar: Reload is on and Back / Forward follow its history, whatever the Bot tab behind it is', () => {
  const s = menuStateOf(front(mk('terminal', 'h')), false, false, { back: false, fwd: true }, true)
  assert.equal(s.hasBrowserTab, true)
  assert.equal(s.canBack, false)
  assert.equal(s.canForward, true)
  assert.equal(menuStateOf(front(mk('terminal', 'h')), false, false, nav).hasBrowserTab, false)
})
