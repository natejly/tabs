import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CodeSession } from '@boathouse/protocol'
import { canPr, panelSurfaces, surfaceRows, type SurfaceEnv } from '../renderer/src/plugins/claude-code/tab/surfaces'
import { rememberScroll, scrollOf } from '../renderer/src/plugins/claude-code/tab/fileScroll'

const env = (o: Partial<SurfaceEnv> & { vcs?: string; ship?: unknown; branch?: string | null } = {}): SurfaceEnv => ({ session: { id: 's', title: 'T', vcs: o.vcs ?? 'git', ...(o.branch === null ? {} : { branch: o.branch ?? 'b' }), ...(o.ship ? { ship: o.ship } : {}) } as unknown as CodeSession, devMode: false, agents: [], hasKind: () => false, openView: () => {}, openSub: () => {}, openKind: () => {}, openBrowser: () => {}, openSide: () => {}, ...o })
const reason = (e: SurfaceEnv, id: string) => surfaceRows(e).find((r) => r.id === id)?.reason

test('the panel "+" lists every surface and says why one cannot open', () => {
  assert.deepEqual(surfaceRows(env()).map((r) => r.id), ['browser', 'side', 'files', 'diff', 'guide', 'terminal', 'subagents', 'pr', 'issue', 'pulls-all', 'issues-all', 'workflow', 'device'])
  assert.match(reason(env({ vcs: 'none' }), 'diff')!, /not a git/)
  assert.match(reason(env(), 'subagents')!, /No subagent/)
  assert.equal(reason(env({ agents: [{ id: 'a', label: 'x' }] }), 'subagents'), null)
  assert.equal(reason(env({ devMode: false }), 'pr'), null) // GP-5: no Dev mode needed
  assert.equal(reason(env({ devMode: true }), 'pr'), null)
  assert.match(reason(env({ vcs: 'none' }), 'pr')!, /not a git/)
  assert.match(reason(env({ ship: { mode: 'branch', noForge: true } }), 'pr')!, /no pull requests/)
  assert.equal(reason(env({ hasKind: (k) => k === 'device' }), 'device'), null)
})

test('Browser and Side chat lead the "+", and every row has its own letter', () => {
  assert.deepEqual(surfaceRows(env()).slice(0, 2).map((r) => r.id), ['browser', 'side'])
  const letters = surfaceRows(env()).map((r) => r.letter)
  assert.ok(letters.every((l) => /^[a-z]$/.test(l ?? '')))
  assert.equal(new Set(letters).size, letters.length)
  assert.equal(letters.includes('o'), false) // the launcher's "Other tabs"
})

test('GP-5: the cross-repo pages open from the "+" when their kind exists', () => {
  for (const [id, kind] of [['pulls-all', 'pulls'], ['issues-all', 'issues']] as const) {
    assert.match(reason(env(), id)!, /not available/)
    assert.equal(reason(env({ hasKind: (k) => k === kind }), id), null)
    const calls: unknown[][] = []
    panelSurfaces().find((p) => p.id === id)!.open(env({ openKind: (...a) => void calls.push(a) }))
    assert.deepEqual(calls.map((c) => [c[0], c[1]]), [[kind, 'all']])
  }
})

test('GP-5: canPr needs git, a branch and a forge', () => {
  const s = (o: object) => ({ vcs: 'git', branch: 'b', ...o }) as never
  assert.equal(canPr(s({})), true)
  assert.equal(canPr(s({ ship: { mode: 'pr' } })), true)
  assert.equal(canPr(s({ vcs: 'none' })), false)
  assert.equal(canPr(s({ branch: undefined })), false)
  assert.equal(canPr(s({ ship: { mode: 'branch', noForge: true } })), false)
})

test('GP-5: the "+" Pull request row is open iff canPr (the header button uses the same predicate)', () => {
  const cases = [{}, { vcs: 'none' }, { branch: null }, { ship: { mode: 'branch', noForge: true } }, { ship: { mode: 'pr' } }, { vcs: 'none', branch: null }]
  for (const c of cases) {
    const e = env(c)
    assert.equal(reason(e, 'pr') === null, canPr(e.session), JSON.stringify(c))
  }
  assert.match(reason(env({ branch: null }), 'pr')!, /no branch/)
})

test('a file remembers its scroll position per session', () => {
  rememberScroll('s', 'a.ts', 120.4)
  assert.equal(scrollOf('s', 'a.ts'), 120)
  assert.equal(scrollOf('s2', 'a.ts'), 0)
  rememberScroll('s', 'a.ts', 0)
  assert.equal(scrollOf('s', 'a.ts'), 0)
})
