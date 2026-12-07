import assert from 'node:assert/strict'
import { test } from 'node:test'
import { manifestIcons, maxSide, rankIcons } from '../shared/siteIcon'

test('maxSide reads the largest declared side; any is a vector', () => {
  assert.equal(maxSide('16x16 32x32'), 32)
  assert.equal(maxSide('180x180'), 180)
  assert.equal(maxSide('any'), 512)
  assert.equal(maxSide(''), 0)
  assert.equal(maxSide('junk'), 0)
})

test('apple-touch-icon and manifest icons beat the small favicon; /favicon.ico is the last guess', () => {
  const page = 'https://mail.example.com/inbox'
  const links = [
    { href: '/fav16.png', rel: 'icon', sizes: '16x16', from: 'link' as const },
    { href: '/apple.png', rel: 'apple-touch-icon', sizes: '180x180', from: 'link' as const },
    { href: '/fav32.png', rel: 'shortcut icon', sizes: '32x32', from: 'link' as const },
  ]
  const man = manifestIcons({ icons: [{ src: 'icons/192.png', sizes: '192x192' }, { src: 'icons/512.png', sizes: '512x512' }, { src: 'mono.png', sizes: '512x512', purpose: 'monochrome' }] }, 'https://mail.example.com/app/manifest.json')
  assert.deepEqual(rankIcons(page, links, man), [
    'https://mail.example.com/app/icons/512.png', 'https://mail.example.com/app/icons/192.png', 'https://mail.example.com/apple.png',
    'https://mail.example.com/fav32.png', 'https://mail.example.com/fav16.png', 'https://mail.example.com/favicon.ico',
  ])
})

test('unsafe or duplicate addresses and mask icons are dropped; a page with no links still has the favicon.ico guess', () => {
  const page = 'http://127.0.0.1:5/x'
  assert.deepEqual(rankIcons(page, []), ['http://127.0.0.1:5/favicon.ico'])
  const r = rankIcons(page, [
    { href: 'javascript:alert(1)', rel: 'icon', from: 'link' }, { href: 'data:image/png;base64,AA', rel: 'icon', from: 'link' },
    { href: '/m.svg', rel: 'mask-icon', from: 'link' }, { href: '/favicon.ico', rel: 'icon', from: 'link' },
  ])
  assert.deepEqual(r, ['http://127.0.0.1:5/favicon.ico'])
  assert.deepEqual(rankIcons('not a url', []), [])
  assert.deepEqual(manifestIcons(null, 'https://a.b/'), [])
})
