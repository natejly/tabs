import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CodeSession } from '@boathouse/protocol'
import { surfaceRows, type SurfaceEnv } from '../renderer/src/plugins/claude-code/tab/surfaces'
import { rememberScroll, scrollOf } from '../renderer/src/plugins/claude-code/tab/fileScroll'

const env = (o: Partial<SurfaceEnv> & { vcs?: string } = {}): SurfaceEnv => ({ session: { id: 's', title: 'T', vcs: o.vcs ?? 'git' } as unknown as CodeSession, devMode: false, agents: [], hasKind: () => false, openView: () => {}, openSub: () => {}, openKind: () => {}, ...o })
const reason = (e: SurfaceEnv, id: string) => surfaceRows(e).find((r) => r.id === id)?.reason

test('the panel "+" lists every surface and says why one cannot open', () => {
  assert.deepEqual(surfaceRows(env()).map((r) => r.id), ['files', 'diff', 'terminal', 'subagents', 'pr', 'issue', 'workflow', 'device'])
  assert.match(reason(env({ vcs: 'none' }), 'diff')!, /not a git/)
  assert.match(reason(env(), 'subagents')!, /No subagent/)
  assert.equal(reason(env({ agents: [{ id: 'a', label: 'x' }] }), 'subagents'), null)
  assert.match(reason(env(), 'pr')!, /Dev mode/)
  assert.equal(reason(env({ devMode: true }), 'pr'), null)
  assert.equal(reason(env({ hasKind: (k) => k === 'device' }), 'device'), null)
})

test('a file remembers its scroll position per session', () => {
  rememberScroll('s', 'a.ts', 120.4)
  assert.equal(scrollOf('s', 'a.ts'), 120)
  assert.equal(scrollOf('s2', 'a.ts'), 0)
  rememberScroll('s', 'a.ts', 0)
  assert.equal(scrollOf('s', 'a.ts'), 0)
})
