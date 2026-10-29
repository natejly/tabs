import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AvatarArt as A } from './avatar-art.js';
import { avatarSvg, beanBase, markSvg, pebbleSvg } from './avatar.js';

const bot = { id: 'b1', name: 'Zed', color: '#9B8CF2', blade: 'stripes', avatar: { glyph: 'code', hat: 'cap', eyewear: 'round', accessory: 'tie', colors: { accent: 'blue' }, outfit: 'hoodie', prop: 'laptop', background: 'dots', shape: 'bean', expression: 'wink', badge: 'star' } };

test('beanBase: palette color wins, else a stable FNV pick from the palette', () => {
  assert.equal(beanBase({ id: 'x', color: '#9b8cf2' }), '#9B8CF2');
  const pick = beanBase({ id: 'abc', color: '#123456' });
  assert.ok(Object.values(A.bladeColors).includes(pick));
  assert.equal(pick, beanBase({ id: 'abc' }));
});

test('pebbleSvg: draws the Bot (no robot), fills every placeholder, no scripts or handlers', () => {
  const s = pebbleSvg(bot);
  assert.ok(s.startsWith('<svg') && s.endsWith('</svg>'));
  assert.ok(!/@[A-Z]+@/.test(s), 'placeholder left over');
  assert.ok(!/<script|\son\w+=|javascript:|🤖/i.test(s));
  assert.ok(s.includes(A.accents.blue) && s.includes('#9B8CF2'));
  assert.ok(pebbleSvg({ id: 'q' }).includes('<path'));
  assert.notEqual(pebbleSvg(bot), pebbleSvg({ ...bot, avatar: { ...bot.avatar, hat: 'crown' } }));
});

test('pebbleSvg: unknown ids, odd colors and bad photos cannot inject markup', () => {
  const evil = { id: '"><script>1</script>', name: '<b>', color: '"><script>', blade: '"/><x', avatar: { hat: '__proto__', shape: 'constructor', expression: '"><x', glyph: 'toString', colors: { accent: '"><x' }, photo: 'data:image/svg+xml;base64,"><script>' } };
  const s = pebbleSvg(evil);
  assert.ok(!/<script|<x|<b>/.test(s));
  assert.ok(!s.includes('<image'));
  const ok = pebbleSvg({ id: 'p', avatar: { photo: 'data:image/png;base64,iVBORw0KGgo=' } });
  assert.ok(ok.includes('<image href="data:image/png;base64,iVBORw0KGgo="'));
});

test('avatarSvg: the main Bot gets the Boathouse mark, others their own Pebble', () => {
  assert.equal(avatarSvg({ id: 'm', isMain: true }), markSvg());
  assert.ok(avatarSvg(bot).includes('clipPath'));
  assert.ok(!markSvg().includes('clipPath'));
});

test('pebbleSvg ids are unique per call so several avatars can share a page', () => {
  const id = (s) => /clipPath id="(\w+)"/.exec(s)[1];
  assert.notEqual(id(pebbleSvg(bot)), id(pebbleSvg(bot)));
});
