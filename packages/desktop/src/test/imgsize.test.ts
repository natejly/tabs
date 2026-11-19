import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imgSize, prepEmbeds, setImgWidth } from '../renderer/src/lib/embeds'

test('imgSize reads a trailing |W or |WxH and leaves other alts alone', () => {
  assert.deepEqual(imgSize('alt|300'), { alt: 'alt', w: 300 })
  assert.deepEqual(imgSize('alt|300x200'), { alt: 'alt', w: 300, h: 200 })
  assert.deepEqual(imgSize('|300'), { alt: '', w: 300 })
  assert.deepEqual(imgSize('a|b|50'), { alt: 'a|b', w: 50 })
  assert.deepEqual(imgSize('plain'), { alt: 'plain' })
  assert.deepEqual(imgSize('a|b'), { alt: 'a|b' })
  assert.deepEqual(imgSize('a|300x'), { alt: 'a|300x' })
  assert.deepEqual(imgSize(undefined), { alt: '' })
})

test('prepEmbeds carries image sizes in the alt and skips code', () => {
  assert.equal(prepEmbeds('![[photo.png|300]]'), '![photo.png|300](<photo.png>)')
  assert.equal(prepEmbeds('![[photo.png|300x200]]'), '![photo.png|300x200](<photo.png>)')
  assert.equal(prepEmbeds('![[photo.png]]'), '![photo.png](<photo.png>)')
  assert.equal(prepEmbeds('![[photo.png|caption]]'), '![photo.png](<photo.png>)')
  assert.equal(prepEmbeds('![[page.html|300]] ![[x.html]]'), '![page.html|300](<page.html>) ![x.html](<x.html>)')
  assert.equal(prepEmbeds('```\n![[a.png|300]]\n```\n`![[b.png|5]]`'), '```\n![[a.png|300]]\n```\n`![[b.png|5]]`')
})

test('prepEmbeds without html leaves html embeds alone but converts images', () => {
  assert.equal(prepEmbeds('![[x.html]] ![[p.png|300]]', false), '![[x.html]] ![p.png|300](<p.png>)')
})

test('setImgWidth rewrites the nth image, replaces sizes, skips code and html embeds', () => {
  assert.equal(setImgWidth('![[x.png]]', 0, 300), '![[x.png|300]]')
  assert.equal(setImgWidth('![[x.png|100x50]]', 0, 300), '![[x.png|300]]')
  assert.equal(setImgWidth('![alt](x.png)', 0, 300), '![alt|300](x.png)')
  assert.equal(setImgWidth('![alt|10x20](<my x.png> "t")', 0, 300), '![alt|300](<my x.png> "t")')
  assert.equal(setImgWidth('![](x.png)', 0, 7), '![|7](x.png)')
  assert.equal(setImgWidth('`![[a.png]]` ![[b.png]] ![c](c.png)', 1, 40), '`![[a.png]]` ![[b.png]] ![c|40](c.png)')
  assert.equal(setImgWidth('![[p.html]] ![h](h.html) ![a](a.png)', 0, 9), '![[p.html]] ![h](h.html) ![a|9](a.png)')
  assert.equal(setImgWidth('```\n![a](a.png)\n```\n![b](b.png)', 0, 9), '```\n![a](a.png)\n```\n![b|9](b.png)')
  assert.equal(setImgWidth('![a](a.png)', 3, 9), '![a](a.png)')
})
