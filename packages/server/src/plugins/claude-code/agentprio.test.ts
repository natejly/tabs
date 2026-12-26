import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { test } from 'node:test'
import { io, lowerSession } from './agentprio.js'

test('a session\'s own process is lowered, and no other child is', { skip: process.platform !== 'linux' }, async () => {
  const start = (id?: string) => spawn('sleep', ['30'], { stdio: 'ignore', env: { PATH: process.env.PATH, ...(id ? { BOATHOUSE_CC_SESSION: id } : {}) } })
  const mine = start('s1'), other = start('s2'), plain = start()
  const score = (p: { pid?: number }) => Number(fs.readFileSync(`/proc/${p.pid}/oom_score_adj`, 'utf8'))
  const nice = (p: { pid?: number }) => os.getPriority(p.pid)
  try {
    const before = [score(other), nice(other)]
    lowerSession('s1', [20, 200])
    for (let i = 0; i < 50 && score(mine) !== 500; i++) await new Promise((r) => setTimeout(r, 20))
    assert.deepEqual([score(mine), nice(mine)], [500, Math.max(10, before[1]!)])
    for (const p of [other, plain]) assert.deepEqual([score(p), nice(p)], before)
  } finally { for (const p of [mine, other, plain]) p.kill('SIGKILL') }
})

test('nothing is read off Linux', () => {
  const real = { ...io }
  Object.assign(io, { platform: 'darwin', children: () => { throw new Error('read') } })
  try { lowerSession('s1', [0]) } finally { Object.assign(io, real) }
})
