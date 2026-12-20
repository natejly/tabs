import assert from 'node:assert/strict'
import { test } from 'node:test'
import { foregroundCommand, type Proc } from './procs.js'
import { hangUp } from './shell.js'
import type { PtyProc } from './term.js'

const table: Proc[] = [
  { pid: 10, ppid: 1, pgid: 10, tpgid: 20, command: '-zsh' },
  { pid: 20, ppid: 10, pgid: 20, tpgid: 20, command: '/usr/local/bin/node /app/node_modules/.bin/vite --port 5173' },
  { pid: 21, ppid: 20, pgid: 20, tpgid: 20, command: 'esbuild --service' },
  { pid: 30, ppid: 10, pgid: 30, tpgid: 20, command: 'sleep 100' }, // a background job is not in front
]

test('a terminal is labelled by its foreground job, none at a bare prompt', () => {
  assert.equal(foregroundCommand(10, table), 'node /app/node_modules/.bin/vite --port 5173')
  assert.equal(foregroundCommand(10, [{ ...table[0]!, tpgid: 10 }, table[3]!]), undefined) // the shell's own group is in front
  assert.equal(foregroundCommand(undefined, table), undefined)
  assert.equal(foregroundCommand(10, [{ ...table[0]!, tpgid: 20 }, { ...table[1]!, command: 'x'.repeat(300) }])!.length, 128)
})

test('closing hangs the shell up, then kills what is left after the grace', async () => {
  const sent: (string | undefined)[] = []
  hangUp({ kill: (s?: string) => { sent.push(s); return true } } as unknown as PtyProc, 5)
  assert.deepEqual(sent, ['SIGHUP'])
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(sent, ['SIGHUP', 'SIGKILL'])
})
