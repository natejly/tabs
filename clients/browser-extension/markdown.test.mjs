import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMarkdown as md } from './markdown.js';

const A = { target: '_blank', rel: 'noopener noreferrer' };
const OK = new Set(['href', 'target', 'rel', 'class']);
const find = (nodes, tag) => nodes.flatMap((n) => (typeof n === 'string' ? [] : [...(n[0] === tag ? [n] : []), ...find(n.slice(2), tag)]));
const walk = (nodes, f) => nodes.forEach((n) => { if (typeof n !== 'string') { f(n); walk(n.slice(2), f); } });
const text = (nodes) => nodes.map((n) => (typeof n === 'string' ? n : text(n.slice(2)))).join('');

test('headings cap at h4, paragraphs turn single newlines into br', () => {
  assert.deepEqual(md('# A\n###### B'), [['h1', {}, 'A'], ['h4', {}, 'B']]);
  assert.deepEqual(md('one\ntwo\n\nthree'), [['p', {}, 'one', ['br', {}], 'two'], ['p', {}, 'three']]);
});

test('inline: bold, italic, strike, code, snake_case, escapes', () => {
  assert.deepEqual(md('**a** __b__ *c* _d_ ~~e~~'), [['p', {}, ['strong', {}, 'a'], ' ', ['strong', {}, 'b'], ' ', ['em', {}, 'c'], ' ', ['em', {}, 'd'], ' ', ['del', {}, 'e']]]);
  assert.deepEqual(md('snake_case_name'), [['p', {}, 'snake_case_name']]);
  assert.deepEqual(md('`a **b**` \\*x\\*'), [['p', {}, ['code', {}, 'a **b**'], ' *x*']]);
  assert.deepEqual(md('***both***'), [['p', {}, ['strong', {}, ['em', {}, 'both']]]]);
  assert.deepEqual(md('2 * 3 * 4'), [['p', {}, '2 * 3 * 4']]);
});

test('links and autolinks', () => {
  assert.deepEqual(md('[x](https://a.b/c "t")'), [['p', {}, ['a', { href: 'https://a.b/c', ...A }, 'x']]]);
  assert.deepEqual(md('see https://a.b/c.'), [['p', {}, 'see ', ['a', { href: 'https://a.b/c', ...A }, 'https://a.b/c'], '.']]);
  assert.deepEqual(md('[m](mailto:a@b.c)')[0][2][1].href, 'mailto:a@b.c');
});

test('lists: bullets, ordered, nested, tasks', () => {
  assert.deepEqual(md('- a\n  - b\n- c'), [['ul', {}, ['li', {}, 'a', ['ul', {}, ['li', {}, 'b']]], ['li', {}, 'c']]]);
  assert.deepEqual(md('1. a\n2) b'), [['ol', {}, ['li', {}, 'a'], ['li', {}, 'b']]]);
  assert.deepEqual(md('* x\n+ y')[0][0], 'ul');
  assert.deepEqual(md('- [x] d\n- [ ] t'), [['ul', {}, ['li', {}, '☑ ', 'd'], ['li', {}, '☐ ', 't']]]);
});

test('fences, blockquote, hr', () => {
  assert.deepEqual(md('```js\nlet a = 1;\n\nb\n```\nafter'), [['pre', {}, ['code', { class: 'lang-js' }, 'let a = 1;\n\nb']], ['p', {}, 'after']]);
  assert.deepEqual(md('~~~\n# not heading\n~~~'), [['pre', {}, ['code', {}, '# not heading']]]);
  assert.deepEqual(md('> q\n> - i'), [['blockquote', {}, ['p', {}, 'q'], ['ul', {}, ['li', {}, 'i']]]]);
  assert.deepEqual(md('a\n\n---\n\n***'), [['p', {}, 'a'], ['hr', {}], ['hr', {}]]);
});

test('tables: alignment, escaped pipe, and no delimiter row yet is a paragraph', () => {
  const t = md('| a | b | c |\n|:--|:-:|--:|\n| 1 | x\\|y | 3 |');
  assert.deepEqual(t, [['div', { class: 'md-table' }, ['table', {}, ['thead', {}, ['tr', {}, ['th', { class: 'al-l' }, 'a'], ['th', { class: 'al-c' }, 'b'], ['th', { class: 'al-r' }, 'c']]], ['tbody', {}, ['tr', {}, ['td', { class: 'al-l' }, '1'], ['td', { class: 'al-c' }, 'x|y'], ['td', { class: 'al-r' }, '3']]]]]]);
  assert.equal(md('| a | b |')[0][0], 'p');
  assert.equal(md('| a | b |\n|--')[0][0], 'p');
});

test('raw HTML stays literal text', () => {
  for (const s of ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>']) {
    assert.deepEqual(md(s), [['p', {}, s]]);
  }
});

test('unsafe link schemes drop the anchor but keep the text', () => {
  for (const u of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,<b>', 'vbscript:msgbox(1)', 'java\tscript:alert(1)', '//evil.test', '/rel']) {
    const out = md(`[x](${u})`);
    assert.equal(find(out, 'a').length, 0, u);
    assert.ok(text(out).includes('x'), u); // whitespace in a bare destination isn't a link at all: literal text, still no anchor
  }
  assert.equal(find(md('[x](<java\nscript:alert(1)>)'), 'a').length, 0);
  assert.equal(find(md('[x](<JAVASCRIPT:alert(1)>)'), 'a').length, 0);
});

const DOC = `# Title
Intro with **bold**, *it*, ~~gone~~, \`code\`, [ok](https://a.b/?q=1&r=(2)) and https://c.d/e_f_g.
Second line <b>x</b> [bad](javascript:1)

- one
  1. nested **b**
  2. two
- [ ] task
- three

> quote *em*
> > deeper

| h1 | h2 |
|:--|--:|
| a | \`b|c\` |
| d | [l](http://x.y) |

---
\`\`\`py
def f():
    return "<script>"
\`\`\`
Done_with_snake and 2 * 3 and __dunder__ ~tilde~ [unclosed](http://x`;

test('every attribute in a big mixed document is whitelisted, no on* or style', () => {
  const tree = md(DOC);
  let n = 0;
  walk(tree, ([, attrs]) => { n++; for (const k of Object.keys(attrs)) assert.ok(OK.has(k) && !/^on|^style$/i.test(k), k); });
  assert.ok(n > 20);
  walk(md('[x](http://a.b)'), ([tag, attrs]) => tag === 'a' && assert.deepEqual(Object.keys(attrs).sort(), ['href', 'rel', 'target']));
  for (const a of find(tree, 'a')) assert.match(a[1].href, /^(https?|mailto):/);
});

test('streaming partials never throw and degrade to literal text', () => {
  assert.deepEqual(md('**bol'), [['p', {}, '**bol']]);
  assert.deepEqual(md('[text](htt'), [['p', {}, '[text](htt']]);
  assert.deepEqual(md('`co'), [['p', {}, '`co']]);
  assert.equal(md('| a | b |\n|--')[0][0], 'p');
  const f = md('```ts\nconst x = 1');
  assert.deepEqual(f, [['pre', {}, ['code', { class: 'lang-ts' }, 'const x = 1']]]);
  assert.equal(find(md('text\n```\nopen'), 'pre').length, 1);
});

test('sweep: every prefix of a mixed document parses', () => {
  for (let i = 0; i <= DOC.length; i++) assert.doesNotThrow(() => md(DOC.slice(0, i)), DOC.slice(0, i));
  for (const s of ['', null, undefined, '\r\n\r\n', '|', '||\n||', '- ', '1.', '>', '[', '](', '\\', '****', '~~~~', '___']) assert.doesNotThrow(() => md(s));
});

test('unmatched openers stay linear (streamed token cost)', () => {
  for (const u of ['_x ', '* a ', '~~a ']) {
    const t = performance.now(); md(u.repeat(5000)); const ms = performance.now() - t;
    console.log(JSON.stringify(u), ms.toFixed(1) + 'ms');
    assert.ok(ms < 100, `${u} took ${ms}ms`);
  }
});
