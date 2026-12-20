import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DesktopUpdateStatus, ProviderUpdateRow } from '@boathouse/protocol'
import { remoteBehind, summarize, updateLine } from '../renderer/src/lib/updates'

const row = (o: Partial<ProviderUpdateRow>): ProviderUpdateRow => ({ id: 'codex', name: 'Codex', installed: true, outdated: false, owner: 'npm', updateCommand: '', manual: false, installCommand: '', advisory: { level: 'ok' }, updateRequired: [], ...o })
const app = (phase: DesktopUpdateStatus['phase']): DesktopUpdateStatus => ({ phase, version: '1.0.0', channel: 'stable', next: '1.1.0' })

test('the sidebar Update button shows for an app update or an outdated CLI Tabs can update; a CLI it does not own only lists a command', () => {
  assert.equal(summarize(null, null).show, false)
  assert.equal(summarize(app('up-to-date'), { checks: true, auto: false, checkedAt: 0, rows: [row({})] }).show, false)
  assert.equal(summarize(app('ready'), null).show, true)
  const s = summarize(app('idle'), { checks: true, auto: false, checkedAt: 0, rows: [row({ outdated: true }), row({ id: 'claude', outdated: true, manual: true }), row({ id: 'grok', installed: false, outdated: true })] })
  assert.deepEqual([s.show, s.updatable.map((r) => r.id), s.skipped.map((r) => r.id)], [true, ['codex'], ['claude']])
  assert.equal(summarize(app('idle'), { checks: true, auto: false, checkedAt: 0, rows: [row({ outdated: true, manual: true })] }).show, false)
})

test('the About line names each outcome', () => {
  assert.match(updateLine(app('available')), /1\.1\.0 is available/)
  assert.match(updateLine({ ...app('downloading'), percent: 49.6 }), /50%/)
  assert.match(updateLine({ ...app('manual'), manual: 'unpackaged' }), /development build/)
  assert.match(updateLine(app('error')), /Could not check/)
})

test('the Update button also offers remote servers behind this Mac: only idle ones with a known older runtime', () => {
  const env = (o: Record<string, unknown>) => ({ id: 'e1', label: 'Box', host: 'box', stage: 'ready', busy: false, forwards: [], runtimeVersion: 'v1', ...o })
  const behind = remoteBehind({ latest: 'v2', envs: [env({}), env({ id: 'e2', runtimeVersion: 'v2' }), env({ id: 'e3', busy: true }), env({ id: 'e4', stage: 'error' }), env({ id: 'e5', runtimeVersion: undefined })] as never })
  assert.deepEqual(behind.map((e) => e.id), ['e1'])
  assert.deepEqual(remoteBehind(null), [])
  assert.equal(remoteBehind({ envs: [env({})] as never }).length, 0, 'no latest known: nothing to compare')
  const s = summarize(app('up-to-date'), null, behind)
  assert.deepEqual([s.show, s.app, s.remote.length], [true, false, 1])
})
