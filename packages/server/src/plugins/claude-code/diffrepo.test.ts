import test from 'node:test'
import assert from 'node:assert/strict'
import { diffTarget, tagRepos } from './diffrepo.js'

const s = { cwd: '/t/proj', taskRepos: [{ name: 'web', path: '/src/web', cwd: '/t/proj/web', branch: 'b', base: 'main' }, { name: 'api', path: '/src/api', cwd: '/t/api', branch: 'b', ship: { mode: 'branch' as const, baseSha: 'abc' } }] }

test('reads the session itself unless another repository is named', () => {
    assert.equal(diffTarget(s as never, undefined), undefined)
    assert.equal(diffTarget(s as never, 'proj'), undefined)
    assert.deepEqual(diffTarget(s as never, 'web'), { cwd: '/t/proj/web', base: 'main' })
    assert.equal(diffTarget(s as never, 'api')?.base, 'abc')
    assert.throws(() => diffTarget(s as never, 'nope'), /No such repository/)
})
test('tags turn-diff files by the repository folder they sit in', () => {
    const f = (path: string) => ({ path, status: 'M' as const })
    assert.deepEqual(tagRepos(s as never, [f('web/a.ts'), f('README.md')]).map((x) => x.repo), ['web', 'proj'])
    assert.equal(tagRepos({ cwd: '/t/proj' } as never, [f('a')])[0]!.repo, undefined)
})
