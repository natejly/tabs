import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as d from './destructive.js'

const fn = (): ((c: string) => boolean) => {
  const f = (d as unknown as { clobbersFiles?: (c: string) => boolean }).clobbersFiles
  assert.equal(typeof f, 'function', 'clobbersFiles is exported')
  return f!
}

test('clobbersFiles: any rm, unlink, truncate, mv, cp, tee, sed -i, ln -f and `>` overwrite, in any wrapper', () => {
  const c = fn()
  for (const s of [
    'rm notes.txt', 'rm -i a', '/bin/rm a', '\\rm a', '"r"m a', 'sudo rm a', 'command rm a', 'env X=1 rm a', 'echo a | xargs rm', 'unlink a', 'truncate -s0 a',
    'mv a b', 'mv x /dev/null', 'mv -f a b', 'cp a b', 'tee out.txt', 'echo hi | tee a', 'sed -i "" s/a/b/ f', 'sed -i.bak s/a/b/ f', 'ln -sf a b',
    'echo hi > a.txt', 'echo hi >a.txt', 'echo hi>a.txt', 'echo hi 2> err.txt', 'echo hi &> a', '> a.txt', 'cat x >| a', 'echo hi >& a',
    'ls && rm a', 'ls; rm a', 'echo $(rm a)', 'echo `rm a`', 'echo "$(rm a)"', 'sh -c "rm a"', "bash -lc 'echo x > a'", 'eval "rm a"', 'find . -exec rm {} \;',
    'echo "$(echo hi > a)"', '(echo hi > a)',
  ]) assert.equal(c(s), true, s)
})

test('clobbersFiles: reads, appends, no-clobber and plain output do not match', () => {
  const c = fn()
  for (const s of [
    'ls', 'cat a', 'echo hi', 'echo hi >> a', 'echo hi > /dev/null', 'echo hi 2>/dev/null', 'ls 2>&1', 'echo hi >&2', 'mv -n a b', 'cp -n a b', 'tee -a a',
    'sed s/a/b/ f', 'ls -la | grep x', 'echo "a > b"', "echo 'a > b'", 'echo a\\>b', 'git status', 'ln -s a b', 'grep ">" f', 'echo "rm a"',
  ]) assert.equal(c(s), false, s)
})
