import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clobbersFiles, gitSub, isDestructive, stripInertHeredocs } from './destructive.js'
import { forceOrReset } from './feel.js'

// QF-A round 6: every string below is data for the classifiers; nothing here runs a command.
const hits = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), true, `${what}: ${c}`) }
const misses = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), false, `${what}: ${c}`) }

test('gitSub: one parser skips every global option and its value', () => {
  for (const g of [['-c', 'k=v'], ['-C', 'dir'], ['--git-dir', 'x'], ['--work-tree', 'x'], ['--namespace', 'x'], ['--config-env', 'a=b'], ['--attr-source', 't'], ['--super-prefix', 'p'], ['--git-dir=x'], ['--no-pager'], ['-c', 'a=b', '-C', 'd', '--git-dir', 'x']])
    assert.equal(gitSub([...g, 'push', 'origin']).sub, 'push', g.join(' '))
  assert.equal(gitSub(['-c', 'alias.p=push', 'p']).runs, true)
  assert.equal(gitSub(['-c', 'core.fsmonitor=x', 'status']).runs, true)
  assert.equal(gitSub(['-c', 'core.hooksPath=/x', 'status']).runs, true)
  assert.equal(gitSub(['-c', 'user.name=x', 'status']).runs, false)
})

test('floors: git global options with separate values do not hide the subcommand', () => {
  hits(['git --git-dir x clean -f', 'git --namespace x clean -fd', 'git --git-dir x branch -D y', 'git --git-dir x checkout .', 'git --git-dir x stash drop', 'git --config-env a=b push -f', 'git -c a=b -C d clean -fd', 'git --work-tree x reset --hard', 'git -c alias.x="!rm -rf ~" x', 'git -c core.fsmonitor=x status', 'git rm -rf .', 'git filter-repo --force'], isDestructive, 'destructive')
  hits(['git -c user.name=x push --force origin x', 'git -C sub push -f', 'git --config-env a=b push -f', 'git -c alias.p=push p origin main', 'git --git-dir x push --force'], forceOrReset, 'force')
  misses(['git -c user.name=x status', 'git -C sub log', 'git --git-dir x status'], isDestructive, 'destructive')
})

test('floors: an xargs replace string as the program, or a shell fed by it, is unreadable', () => {
  hits(['echo rm | xargs -I{} {} -rf ~', "printf 'rm\\n' | xargs -I@ @ -rf ~", "echo rm | xargs -I{} sh -c '{} -rf ~'", 'echo git | xargs -I{} {} push -f', "echo 'git push -f' | xargs -I{} sh -c '{}'", 'echo rm | xargs --replace={} {} -rf ~', 'echo rm | xargs -i {} -rf ~', 'echo rm | xargs -J % % -rf ~', 'echo rm | xargs -I{} nice {} -rf ~'], isDestructive, 'destructive')
  hits(["echo 'git push -f' | xargs -I{} sh -c '{}'", 'echo git | xargs -I{} {} push -f'], forceOrReset, 'force')
  misses(['echo a | xargs -I{} echo {}', 'echo a | xargs -n 1 ls'], isDestructive, 'destructive')
})

test('floors: a brace-expanded program word is unreadable', () => {
  hits(['{rm,-rf,~}', '{rm,-rf,/tmp/x}', '/bin/{rm,-rf,x}'], isDestructive, 'destructive')
})

test('floors: interpreter inline code in every spelling', () => {
  hits([
    "python3 -c'import shutil;shutil.rmtree(1)'", "perl -e'unlink q(x)'", "perl -pe'unlink q(x)' f", "node -e'require(\"fs\").rmSync(1)'", 'python3 -c "$(echo import)"',
    "python3 <<< 'import shutil'", "echo 'import shutil' | python3", "python3 - <<'EOF'\nimport shutil\nEOF", "node <<< 'x'", "echo x | perl", "echo x | ruby", "ruby <<< 'x'",
    "deno eval 'Deno.removeSync(1)'", "python3 -c 'eval(1)'", "python3 -c 'exec(1)'", "python3 -c 'print(\"\\x73\")'", "node -e 'x(\"\\u0073\")'", "python3 -c 'getattr(os, 1)'",
    'pwsh -Command "rm -rf ~"', "ash -c 'rm -rf ~'", "rbash -c 'rm -rf ~'", "busybox ash -c 'rm -rf ~'", "nu -c 'rm -rf ~'", "elvish -c 'rm -rf ~'", "xonsh -c 'rm -rf ~'", 'pwsh -c "rm -rf ~"',
  ], isDestructive, 'destructive')
  misses(["python3 -c 'print(1)'", 'python3 script.py', 'cat x | python3 tool.py', "python3 tool.py <<< 'data'", 'node --version', "node -e 'console.log(1)'"], isDestructive, 'destructive')
})

test('a here-doc body dropped as data still leaves the interpreter command line a floor hit', () => {
  const c = "python3 - <<'EOF'\nimport shutil\nEOF"
  assert.equal(isDestructive(stripInertHeredocs(c)), true)
  assert.equal(isDestructive("python3 tool.py <<'EOF'\ndata\nEOF"), false)
  assert.equal(isDestructive("cat <<'EOF'\ndata\nEOF"), false)
})

test('floors: g-prefixed GNU programs are the program', () => {
  hits(['grm -rf ~', 'gfind . -delete', 'gdd of=/dev/disk2', 'gshred x', 'gtruncate -s 0 x', 'gtimeout 5 grm -rf ~'], isDestructive, 'destructive')
  hits(['gtruncate -s 0 x', 'gsed -i s/a/b/ f', 'gtee f', 'grm x', 'gmv a b'], clobbersFiles, 'clobber')
})

test('floors: the cheap minor items', () => {
  hits(['docker rmi x', 'docker image rm x', 'podman system prune', 'tar --remove-files -cf a.tar x', 'tar --to-command=x -xf a', 'find . -fprint f', 'find . -fls f', 'fakeroot rm -rf ~', 'gdb -ex "rm"', 'faketime x rm -rf ~', 'numactl -N 0 rm -rf ~', 'lldb -o x'], isDestructive, 'destructive')
})
