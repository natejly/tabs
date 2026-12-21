import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { childEnv } from './childenv.js'
import * as core from './gitenv.js'
import * as plugin from './plugins/claude-code/git.js'
import { childEnv as termChildEnv } from './plugins/claude-code/term.js'

// QF-H round 8: the git hardening moved to core so jobs.ts and the extract worker need no plugin import; the plugin's names must stay the very same functions.
test('the claude-code plugin re-exports the core git hardening, not a copy', () => {
  for (const k of ['GitRefused', 'HARDEN', 'NO_ATTRS', 'hardenPairs', 'readEnv', 'repoExecPairs', 'repoExecPairsSync', 'resetOwnerConfig', 'safeEnv'] as const) assert.equal(plugin[k], core[k], k)
  assert.equal(termChildEnv, childEnv)
})

test('core files that use the git hardening or the extract worker import no plugin', () => {
  const src = (f: string) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')
  assert.doesNotMatch(src('./jobs.ts'), /plugins\/claude-code/)
  assert.doesNotMatch(src('./uploads/extract.worker.ts'), /plugins\//)
  assert.doesNotMatch(src('./uploads/extract.ts'), /plugins\//)
  assert.doesNotMatch(src('./gitenv.ts'), /plugins\//)
})

test('readEnv still empties a repo program setting and pins the empty attribute source', () => {
  const e = core.readEnv([['filter.x.clean', 'touch /tmp/never']])
  const n = Number(e.GIT_CONFIG_COUNT)
  const kv = Array.from({ length: n }, (_, i) => [e[`GIT_CONFIG_KEY_${i}`], e[`GIT_CONFIG_VALUE_${i}`]])
  assert.ok(kv.some(([k]) => k === 'filter.x.clean'))
  assert.equal(e.GIT_ATTR_SOURCE, core.NO_ATTRS)
})
