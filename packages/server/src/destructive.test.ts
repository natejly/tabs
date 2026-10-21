import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDestructive } from './destructive.js'

test('isDestructive: flags delete/reset/force shapes, not ordinary commands', () => {
  const yes = [
    'rm -rf /tmp/x', 'rm -f a', 'rm -R dir', 'rm a b', 'rm *.log x', 'rmdir d', 'find . -name x -delete',
    'git push --force', 'git push -f origin main', 'git push --force-with-lease', 'git push origin +main',
    'git reset --hard HEAD~1', 'git clean -fd', 'git branch -D old', 'git checkout -- .', 'git restore .', 'git checkout .',
    'git stash drop', 'git stash clear', 'shred f', 'truncate -s0 f', 'mkfs.ext4 /dev/sda', 'dd if=a of=/dev/sda',
    'psql -c "DROP TABLE users"', 'DROP DATABASE x', 'TRUNCATE users', 'DELETE FROM users;',
    'kill -9 123', 'killall node', 'pkill node', 'shutdown now', 'reboot', 'halt',
    'chmod -R 777 /', 'chown -R me ~', 'docker system prune', 'docker rm -f c', 'docker volume rm v', 'ls && rm -rf x',
  ]
  const no = ['rm file.txt', 'ls -rf', 'git push', 'git push origin main', 'git reset', 'grep -r foo', 'find . -name x', 'echo rm',
    'DELETE FROM users WHERE id = 1', 'kill 123', 'chmod -R 755 ./dir', 'git checkout main', 'git branch -d x', 'git stash']
  for (const c of yes) assert.equal(isDestructive(c), true, c)
  for (const c of no) assert.equal(isDestructive(c), false, c)
})
