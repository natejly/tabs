// Minimal Markdown -> node tree for the side panel. Pure (no DOM) so node:test runs it. A node is a string or [tag, attrs, ...children].
// Raw HTML is never interpreted (it stays text); links only keep an href for http(s)/mailto. Unmatched markers (streaming partials) render literally.
const AL = /[\p{L}\p{N}]/u, PUNCT = /[!-\/:-@\[-`{-~]/;
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/, HEAD = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/, HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LI = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/, DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/, BQ = /^ {0,3}>/;
const LINK = /^\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;
const indent = (s) => /^ */.exec(s)[0].length;

/** Absolute http(s)/mailto URL -> normalized href, else null. URL() strips tab/newline/leading control chars, so "java\nscript:" parses as javascript: and fails the check. */
const safe = (u) => { try { const x = new URL(u.trim()); return ['http:', 'https:', 'mailto:'].includes(x.protocol) ? x.href : null; } catch { return null; } };
const aLink = (href, kids) => ['a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...kids];

// Index of the closer for marker `mk` in s from i: skips escapes, code spans and (for 1-char markers) doubled runs.
function closer(s, i, mk) {
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === '`') { const n = /^`+/.exec(s.slice(j))[0].length, k = s.indexOf('`'.repeat(n), j + n); j = (k < 0 ? j + n : k + n) - 1; }
    else if (s.startsWith(mk, j)) {
      if (mk.length === 1 && s[j + 1] === mk) { j++; continue; }
      if (j > i && !/\s/.test(s[j - 1]) && (mk[0] !== '_' || !AL.test(s[j + mk.length] || ''))) return j;
    }
  }
  return -1;
}

function inline(s, inLink = false) {
  const out = [], miss = {}; let t = '', i = 0; // miss[mk]: a failed closer scan from here means every later start fails too
  const put = (...n) => { if (t) out.push(t); t = ''; out.push(...n); };
  while (i < s.length) {
    const c = s[i]; let m;
    if (c === '\\' && PUNCT.test(s[i + 1] || '')) { t += s[i + 1]; i += 2; }
    else if (c === '\n') { put(['br', {}]); i++; }
    else if (c === '`') {
      const n = /^`+/.exec(s.slice(i))[0].length; let k = i + n;
      while ((k = s.indexOf('`'.repeat(n), k)) >= 0 && (s[k - 1] === '`' || s[k + n] === '`')) k++;
      if (k < 0) { t += '`'.repeat(n); i += n; continue; }
      let code = s.slice(i + n, k).replace(/\n/g, ' ');
      if (/^ .*\S.* $/.test(code)) code = code.slice(1, -1);
      put(['code', {}, code]); i = k + n;
    } else if (c === '[' && !inLink && (m = bracket(s, i))) { const kids = inline(m.text, true); put(...(m.href ? [aLink(m.href, kids)] : kids)); i = m.end; }
    else if (c === 'h' && !inLink && !AL.test(s[i - 1] || ' ') && (m = /^https?:\/\/[^\s<>]+/i.exec(s.slice(i)))) {
      let u = m[0];
      for (;;) { const v = u.replace(/[.,;:!?'"*_~\]]$/, ''); if (v !== u) u = v; else if (u.endsWith(')') && u.split(')').length > u.split('(').length) u = u.slice(0, -1); else break; }
      const href = safe(u);
      if (href) { put(aLink(href, [u])); i += u.length; } else { t += c; i++; }
    } else if ('*_~'.includes(c)) {
      const mk = s.startsWith(c.repeat(3), i) && c !== '~' ? c.repeat(3) : s.startsWith(c + c, i) ? c + c : c === '~' ? '' : c;
      const next = s[i + mk.length] || ' ', end = mk && !/\s/.test(next) && !(c === '_' && AL.test(s[i - 1] || ' ')) && !(i + mk.length >= miss[mk]) ? closer(s, i + mk.length, mk) : -1;
      if (end < 0 && mk) miss[mk] = Math.min(miss[mk] ?? Infinity, i + mk.length);
      if (end < 0) { t += mk || c; i += mk.length || 1; continue; }
      const kids = inline(s.slice(i + mk.length, end), inLink);
      put(mk.length === 3 ? ['strong', {}, ['em', {}, ...kids]] : c === '~' ? ['del', {}, ...kids] : [mk.length === 2 ? 'strong' : 'em', {}, ...kids]);
      i = end + mk.length;
    } else { t += c; i++; }
  }
  if (t) out.push(t);
  return out;
}

// [text](dest "title") at s[i]; href is null when the scheme isn't allowed (text still shown). null if not a link (yet).
function bracket(s, i) {
  let d = 1, j = i + 1;
  for (; j < s.length && d; j++) { if (s[j] === '\\') j++; else if (s[j] === '[') d++; else if (s[j] === ']') d--; }
  const m = d === 0 && s[j] === '(' && LINK.exec(s.slice(j));
  if (!m) return null;
  return { text: s.slice(i + 1, j - 1), href: safe(m[1].replace(/^<|>$/g, '').replace(/\\(.)/g, '$1')), end: j + m[0].length };
}

const cells = (s) => { s = s.trim(); if (s[0] === '|') s = s.slice(1); if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1); return s.split(/(?<!\\)\|/).map((c) => c.trim()); };
const startsBlock = (L, j) => FENCE.test(L[j]) || HEAD.test(L[j]) || HR.test(L[j]) || BQ.test(L[j]) || LI.test(L[j]) || (L[j].includes('|') && DELIM.test(L[j + 1] || ''));

function list(L, i) {
  const first = LI.exec(L[i]), base = first[1].length, ord = /\d/.test(first[2]), items = [];
  while (i < L.length) {
    const m = LI.exec(L[i]);
    if (!m || m[1].length !== base || /\d/.test(m[2]) !== ord) break;
    const w = L[i].length - m[3].length, task = /^\[([ xX])\][ \t]+/.exec(m[3]), item = [task ? m[3].slice(task[0].length) : m[3]]; i++;
    while (i < L.length) {
      if (L[i].trim()) { if (indent(L[i]) <= base) break; item.push(L[i].slice(Math.min(indent(L[i]), w))); i++; continue; }
      let j = i; while (j < L.length && !L[j].trim()) j++;
      if (j < L.length && indent(L[j]) > base) { item.push(...Array(j - i).fill('')); i = j; } else { if (j < L.length && LI.test(L[j]) && indent(L[j]) === base) i = j; break; }
    }
    const kids = blocks(item);
    if (kids[0]?.[0] === 'p') kids.splice(0, 1, ...kids[0].slice(2)); // tight item: no <p> wrapper
    items.push(['li', {}, ...(task ? [task[1] === ' ' ? '☐ ' : '☑ '] : []), ...kids]);
  }
  return [[ord ? 'ol' : 'ul', {}, ...items], i];
}

function blocks(L) {
  const out = []; let i = 0;
  while (i < L.length) {
    const l = L[i]; let m;
    if (!l.trim()) i++;
    else if ((m = FENCE.exec(l))) { // an unclosed fence runs to the end, so streaming code already renders as code
      const close = new RegExp(`^ {0,3}${m[1][0]}{${m[1].length},}\\s*$`), body = [], lang = m[2].replace(/[^\w+#.-]/g, '');
      for (i++; i < L.length && !close.test(L[i]); i++) body.push(L[i]);
      i++; out.push(['pre', {}, ['code', lang ? { class: 'lang-' + lang } : {}, body.join('\n')]]);
    } else if ((m = HEAD.exec(l))) { out.push(['h' + Math.min(m[1].length, 4), {}, ...inline(m[2])]); i++; }
    else if (HR.test(l)) { out.push(['hr', {}]); i++; }
    else if (BQ.test(l)) { const q = []; for (; i < L.length && BQ.test(L[i]); i++) q.push(L[i].replace(/^ {0,3}> ?/, '')); out.push(['blockquote', {}, ...blocks(q)]); }
    else if (l.includes('|') && DELIM.test(L[i + 1] || '') && cells(l).length === cells(L[i + 1]).length) { // header without its delimiter row yet falls through to a paragraph
      const head = cells(l), al = cells(L[i + 1]).map((a) => (a[0] === ':' ? (a.endsWith(':') ? 'al-c' : 'al-l') : a.endsWith(':') ? 'al-r' : ''));
      const row = (cs, tag) => ['tr', {}, ...head.map((_, k) => [tag, al[k] ? { class: al[k] } : {}, ...inline(cs[k] || '')])], rows = [];
      for (i += 2; i < L.length && L[i].trim() && L[i].includes('|'); i++) rows.push(row(cells(L[i]), 'td'));
      out.push(['div', { class: 'md-table' }, ['table', {}, ['thead', {}, row(head, 'th')], ['tbody', {}, ...rows]]]);
    } else if (LI.test(l)) { const [node, next] = list(L, i); out.push(node); i = next; }
    else { const p = [l.trim()]; for (i++; i < L.length && L[i].trim() && !startsBlock(L, i); i++) p.push(L[i].trim()); out.push(['p', {}, ...inline(p.join('\n'))]); }
  }
  return out;
}

export const parseMarkdown = (src) => blocks(String(src ?? '').replace(/\r\n?/g, '\n').split('\n'));
