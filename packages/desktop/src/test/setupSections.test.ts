import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupProjects, matching, resultLines } from '../renderer/src/components/onboarding/sections/projectsLogic.js'

const row = (path: string, lastUsedAt: number, repository?: string) => ({ path, label: path.split('/').pop()!, ...(repository ? { repository } : {}), conversations: 3, lastUsedAt, preselected: true })

test('projects are grouped by repository, most recent first, and searched by name, path or repository', () => {
  const rows = [row('/a/site', 1), row('/a/app', 3, 'acme/app'), row('/b/app-copy', 2, 'Acme/app')]
  assert.deepEqual(groupProjects(rows).map((g) => [g.name, g.rows.map((r) => r.label)]), [['acme/app', ['app', 'app-copy']], [undefined, ['site']]])
  assert.deepEqual(matching(rows, ' ACME ').map((r) => r.label), ['app', 'app-copy'])
  assert.equal(matching(rows, '').length, 3)
})

test('the result says what was added, what was left out and why', () => {
  const lines = resultLines({ added: ['/a/app'], refused: ['/etc'], reasons: { '/etc': 'It is not a repository with conversations.' }, conversations: { imported: 2, waiting: 4, already: 1, older: 2, running: 0, empty: 0, unreadable: 1, unavailable: 0, more: ['/a/app'], failed: [] } })
  assert.deepEqual(lines, ['Added: app', 'Not added: /etc. It is not a repository with conversations.', 'Conversations brought in: 2', 'Skipped: 1 already here, 2 not used in 30 days, 1 could not be read', 'Still waiting: 4'])
})
