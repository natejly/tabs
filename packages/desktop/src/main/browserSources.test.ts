import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { firefoxCookies, installedSources, parseBinaryCookies, parseFirefoxProfiles, sourceRoot } from './browserSources'

describe('browserSources', () => {
  it('lists only profiles, not Install blocks, and refuses escaping paths', () => {
    const ini = '[Install4F96]\nDefault=Profiles/x\n[Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/abc.default-release\n[Profile1]\nName=bad\nIsRelative=1\nPath=../../etc\n[Profile2]\nName=abs\nIsRelative=0\nPath=/tmp/x\n'
    assert.deepEqual(parseFirefoxProfiles(ini), [{ dir: 'Profiles/abc.default-release', name: 'default-release' }])
  })
  it('reads Firefox expiry in ms for schema 16+ and drops expired and empty rows', () => {
    const rows = [{ host: '.a.com', name: 'k', value: 'v', path: '/', expiry: 4_000_000_000_000, isSecure: 1, isHttpOnly: 0, sameSite: 1 }, { host: 'b.com', name: 'old', value: 'v', expiry: 5 }, { host: 'c.com', name: 'e', value: '', expiry: 0 }]
    const c = firefoxCookies(rows, 16, 1000)
    assert.equal(c.length, 1)
    assert.deepEqual(c[0], { host: '.a.com', name: 'k', value: 'v', path: '/', secure: true, httpOnly: false, sameSite: 'Lax', expires: 4_000_000_000 })
  })
  it('parses a Safari binarycookies file and rejects junk', () => {
    const str = (...p: string[]) => Buffer.from(p.map((x) => x + '\0').join(''))
    const body = str('.a.com', 'sid', '/', 'secret')
    const rec = Buffer.alloc(56 + body.length)
    rec.writeUInt32LE(rec.length, 0); rec.writeUInt32LE(5, 8) // secure + httpOnly
    let o = 56; [16, 20, 24, 28].forEach((f, i) => { rec.writeUInt32LE(o, f); o += ['.a.com', 'sid', '/', 'secret'][i]!.length + 1 })
    body.copy(rec, 56); rec.writeDoubleLE(4_000_000_000 - 978_307_200, 40)
    const page = Buffer.alloc(16 + rec.length)
    page.writeUInt32LE(1, 4); page.writeUInt32LE(16, 8); rec.copy(page, 16)
    const head = Buffer.alloc(12); head.write('cook', 0, 'latin1'); head.writeUInt32BE(1, 4); head.writeUInt32BE(page.length, 8)
    const c = parseBinaryCookies(Buffer.concat([head, page]), 1000)
    assert.deepEqual(c, [{ host: '.a.com', name: 'sid', value: 'secret', path: '/', secure: true, httpOnly: true, sameSite: 'unspecified', expires: 4_000_000_000 }])
    assert.throws(() => parseBinaryCookies(Buffer.from('nope1234'), 0))
  })
  it('finds installed browsers and keeps real roots out of e2e', () => {
    assert.deepEqual(installedSources('/h', (p) => p === '/h/Library/Application Support/BraveSoftware/Brave-Browser', 'darwin').map((s) => s.id), ['brave'])
    assert.equal(sourceRoot('brave', undefined, { BOATHOUSE_E2E: '1', TMPDIR: '/t' } as never), '/t/boathouse-e2e-no-brave')
    assert.equal(sourceRoot('chrome', '/fixture', {} as never), '/fixture')
  })
})
