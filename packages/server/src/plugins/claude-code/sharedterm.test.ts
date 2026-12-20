import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { join, leave, leader, mayType, resized, sharedGrid, type Viewer } from './sharedterm.js'

const mk = (role: 'operate' | 'watch' = 'operate') => { const out: object[] = []; return { v: { role, send: (o: object) => out.push(o) } as Viewer, out } }
const sh = () => { const sizes: number[][] = []; return { s: { pty: { resize: (c: number, r: number) => sizes.push([c, r]) } } as unknown as Parameters<typeof join>[0], sizes } }

describe('shared terminals', () => {
  it('shares the smallest grid among operators', () => {
    assert.deepEqual(sharedGrid([{ cols: 100, rows: 30 }, { cols: 80, rows: 40 }]), { cols: 80, rows: 30 })
    assert.equal(sharedGrid([]), null)
  })
  it('one viewer answers queries; watchers type nothing; leadership passes on leave', () => {
    const { s, sizes } = sh(); const a = mk(), b = mk(), w = mk('watch')
    join(s, a.v); join(s, b.v); join(s, w.v)
    assert.equal(leader(s), a.v)
    assert.equal(mayType(s, a.v, '\x1b[1;1R'), true)
    assert.equal(mayType(s, b.v, '\x1b[1;1R'), false)
    assert.equal(mayType(s, b.v, 'ls\r'), true)
    assert.equal(mayType(s, w.v, 'ls\r'), false)
    resized(s, a.v, { cols: 120, rows: 40 }); resized(s, b.v, { cols: 90, rows: 50 })
    assert.deepEqual(sizes.at(-1), [90, 40])
    assert.deepEqual(a.out.at(-1), { t: 'size', cols: 90, rows: 40 })
    leave(s, a.v)
    assert.equal(leader(s), b.v)
    assert.deepEqual(b.out.at(-1), { t: 'answers', on: true })
  })
})
