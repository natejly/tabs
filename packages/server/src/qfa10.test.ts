import assert from 'node:assert/strict'
import { test } from 'node:test'
import { envRuns, gitSub, isDestructive } from './destructive.js'
import { forceOrReset } from './feel.js'
import { GIT_CLASS_HITS, GIT_CLASS_PLAIN } from './qfa10.corpus.js'

// QF-A round 10: every string below is data for the classifiers; nothing here runs a command.
const hits = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), true, `${what}: ${c}`) }
const misses = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), false, `${what}: ${c}`) }
const both = (cs: string[], what: string) => { hits(cs, isDestructive, `${what} (destructive)`); hits(cs, forceOrReset, `${what} (force)`) }

test('git: clone and init config, template and the other options that run a program are floor hits (three spellings each)', () => {
  for (const [what, cs] of Object.entries(GIT_CLASS_HITS)) both(cs, what)
  misses(GIT_CLASS_PLAIN, isDestructive, 'harmless git')
  misses(GIT_CLASS_PLAIN, forceOrReset, 'harmless git (force)')
})

test('gitSub reads clone and init options', () => {
  assert.equal(gitSub(['clone', '-c', 'core.sshCommand=x', 'u']).runs, true)
  assert.equal(gitSub(['clone', '-ccore.sshCommand=x', 'u']).runs, true)
  assert.equal(gitSub(['clone', '--config=core.sshCommand=x', 'u']).runs, true)
  assert.equal(gitSub(['clone', '-c', 'user.name=a', 'u']).runs, false)
  assert.equal(gitSub(['init', '--template=/t']).runs, true)
  assert.equal(gitSub(['clone', '--template', '/t', 'u']).runs, true)
  assert.equal(gitSub(['--exec-path=/t', 'status']).runs, true)
  assert.equal(gitSub(['--exec-path']).runs, false)
})

const ENV_SUBSCRIPT = [
  'GIT_PAGER[0]=x git log', 'X=1 GIT_PAGER[0]=x git log', 'env GIT_SSH_COMMAND[1]=x git fetch', 'export PAGER[0]=x', 'GIT_PAGER[0]+=x git log', 'RSYNC_RSH[2]=x rsync a b', 'sudo LD_PRELOAD[0]=x ls',
  'a[$(x)]=1 ls', 'declare GIT_PAGER[0]=x',
]
const ENV_SUBSCRIPT_PLAIN = ['CI[0]=1 pnpm test', 'TZ[1]=UTC date']

test('NAME[subscript]=value is read like NAME= and NAME+=', () => {
  both(ENV_SUBSCRIPT, 'subscript assignment')
  misses(ENV_SUBSCRIPT_PLAIN, isDestructive, 'harmless names')
  assert.equal(envRuns('GIT_PAGER[0]=x'), true)
  assert.equal(envRuns('PAGER[0]=cat'), true)
  assert.equal(envRuns('GIT_PAGER=cat'), false)
  assert.equal(envRuns('a[$(x)]=1'), true)
})
