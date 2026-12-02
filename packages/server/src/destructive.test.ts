import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gitForceOrReset, isDestructive, stripInertHeredocs } from './destructive.js'

test('isDestructive: flags delete/reset/force shapes, not ordinary commands', () => {
  const yes = [
    'rm -rf /tmp/x', 'rm -f a', 'rm -R dir', 'rm a b', 'rm *.log x', 'rmdir d', 'find . -name x -delete',
    'git push --force', 'git push -f origin main', 'git push --force-with-lease', 'git push origin +main',
    'git reset --hard HEAD~1', 'git clean -fd', 'git branch -D old', 'git checkout -- .', 'git restore .', 'git checkout .',
    'git stash drop', 'git stash clear', 'shred f', 'truncate -s0 f', 'mkfs.ext4 /dev/sda', 'dd if=a of=/dev/sda',
    'psql -c "DROP TABLE users"', 'DROP DATABASE x', 'TRUNCATE users', 'DELETE FROM users;',
    'kill -9 123', 'killall node', 'pkill node', 'shutdown now', 'reboot', 'halt',
    'chmod -R 777 /', 'chown -R me ~', 'docker system prune', 'docker rm -f c', 'docker volume rm v', 'ls && rm -rf x',
    // quoting / path / wrapper evasions
    'r"m" -rf x', "'rm' -rf x", '/bin/rm -rf x', '\\rm -rf x', 'command rm -rf x', 'env X=1 rm -rf x', 'nice rm -rf x',
    'FOO=1 rm -rf x', 'sudo rm -rf x', 'sudo -u root rm -rf /tmp/x', 'doas rm -rf x', 'timeout 5 rm -rf x', "$'\\x72m' -rf x",
    'xargs rm -rf', 'xargs rm', 'find . -print0 | xargs -0 rm', 'xargs -0 -n1 -I{} rm {}',
    'sh -c "rm -rf x"', "bash -lc 'rm -rf x'", 'eval "rm -rf x"', '$(rm -rf x)', 'echo $(rm -rf x)', 'echo `rm -rf x`', 'echo "$(rm -rf x)"',
    // separators
    'ls; rm -rf x', 'true || rm -rf x', '(rm -rf x)', '{ rm -rf x; }', 'ls\nrm -rf x',
    // rm shapes
    'rm -r -f x', 'rm -fr x', 'rm --recursive --force x', 'rm -rf -- x', 'rm -rf *', 'rm -rf ./*', 'rm -rf ~/*', 'rm -rf', 'rm -i a b',
    'rm -rf "my dir"', 'rm /', 'rm ~', 'rm $HOME', 'rm *.log',
    // git
    'git push origin main --force', 'git push --force-with-lease origin main', 'git push --force-with-lease=main origin main',
    'git push -f', 'git push -fu origin main', 'git push --delete origin b', 'git push -d origin b', 'git push origin :branch',
    'git push origin :old', 'git -C repo push -f', 'git -c k=v --no-pager push --force', 'git --git-dir=x push -f',
    'git clean --force', 'git branch --delete --force x', 'git restore --source=X .', 'git filter-branch', 'git update-ref -d refs/x',
    // find
    'find . -delete', 'find /tmp -delete -name x', "find . -name '*.log' -delete", 'find . -exec rm {} +',
    'find . -execdir rm -rf {} \\;', 'find . -type f -exec rm -f {} \\;',
    // misc
    'poweroff', 'kill -s KILL 12', 'kill -s 9 12', 'kill -SIGKILL 1', 'docker container prune', 'docker volume prune', 'docker rm --force c',
    "sqlite3 db.sqlite 'DELETE FROM t'", 'mysql -e "TRUNCATE t"', 'psql -c "drop schema s"', 'chmod --recursive 777 /',
  ]
  const no = [
    'rm file.txt', 'rm -- file.txt', 'rm -v file.txt', 'rm', 'rm "a b"', 'ls -rf', 'git push', 'git push origin main', 'git push -u origin main',
    'git push origin main && echo done', 'git reset', 'grep -r foo', 'find . -name x', 'echo rm',
    'DELETE FROM users WHERE id = 1', 'kill 123', 'kill -TERM 12', 'chmod -R 755 ./dir', 'git checkout main', 'git branch -d x', 'git stash',
    'echo rm -rf', 'grep "rm -rf" file', 'git log --grep "rm -rf"', 'git log -p -- rm', 'git commit -m "fix reboot"', 'cat halt.txt',
    'grep shutdown app.log', 'npm run reboot', './reboot.sh', 'echo "DROP TABLE"', 'echo "DROP TABLE x"', 'echo \'rm -rf /\'', "printf 'reboot'",
    "grep -r 'DELETE FROM' src", "sqlite3 db.sqlite 'DELETE FROM t WHERE id=1'", 'xargs echo', 'echo $(date)', 'echo "unbalanced',
    'rm file.txt # rm -rf x', 'command -v rm', 'docker ps', 'docker rm c', 'docker image prune', 'ls > out.txt', 'git -C repo status',
  ]
  for (const c of yes) assert.equal(isDestructive(c), true, c)
  for (const c of no) assert.equal(isDestructive(c), false, c)
})

test('gitForceOrReset: argv after git; force spellings and hard reset only', () => {
  const yes = ['push --force origin main', 'push -f', 'push -fu', 'push origin +main', 'push --force-with-lease', 'push --force-w origin main', 'push --force-if-includes', 'push --fo', '-C repo push -f', '-c a=b --git-dir=x push -f', 'reset --hard', 'reset --hard HEAD~1', 'push --delete origin x', 'push -d origin x', 'push origin :branch', 'push --mirror backup']
  const no = ['push origin main', 'push --no-verify', 'push -u origin main', 'checkout main', 'reset --soft HEAD~1', 'push --fox']
  for (const c of yes) assert.equal(gitForceOrReset(c.split(' ')), true, c)
  for (const c of no) assert.equal(gitForceOrReset(c.split(' ')), false, c)
})

test('isDestructive: xcrun is a wrapper', () => assert.equal(isDestructive('xcrun git reset --hard'), true))

test('stripInertHeredocs: drops only provably inert bodies and keeps everything around them', () => {
  const j = (...l: string[]): string => l.join('\n')
  const same = [
    "bash <<'EOF'\nx\nEOF", "cat <<'EOF' | sh\nx\nEOF", "python3 <<EOF\n$(x)\nEOF", "python3 <<'EOF'\nx", "python3 <<'EOF'\nx\n EOF", "python3 <<'EOF'\nx\nEOF ",
    "sudo cat <<'EOF'\nx\nEOF", "python3 <<'EOF' > >(sh)\nx\nEOF", "echo '<<EOF'\nx\nEOF", "cat <<<'x'\ny\nx", "echo $((1<<3))\n3",
  ]
  for (const c of same) assert.equal(stripInertHeredocs(c), c, c)
  assert.equal(stripInertHeredocs(j("python3 - <<'EOF'", 'x', 'EOF')), "python3 - <<'EOF'\n")
  assert.equal(stripInertHeredocs(j("cd d && FOO=1 /usr/bin/env python3 - <<\"E\" && ls", 'a b', 'E', 'git status')), 'cd d && FOO=1 /usr/bin/env python3 - <<"E" && ls\n\ngit status')
  assert.equal(stripInertHeredocs(j('cat <<-EOF', '\tx', '\tEOF')), 'cat <<-EOF\n')
  assert.equal(stripInertHeredocs(j("python3 <<'A' && bash <<'B'", 'x', 'A', 'y', 'B')), "python3 <<'A' && bash <<'B'\n\ny\nB")
  assert.equal(stripInertHeredocs(j("python3 <<'A' <<'B'", 'x', 'A', 'y', 'B', 'ls')), "python3 <<'A' <<'B'\n\n\nls")
  assert.equal(stripInertHeredocs("python3 <<'EOF'; # it's fine\nx\nEOF"), "python3 <<'EOF'; # it's fine\n") // an apostrophe in a comment does not open a quote
})
