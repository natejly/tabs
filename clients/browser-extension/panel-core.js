// Pure logic for sidepanel.js (no DOM, no chrome.*), so node:test can run it. Entries are full snapshots: SSE and the transcript send the whole body each time.
import { ACCENTS, THEMES } from './themes.js';

/** Insert or replace by entryId; a stale snapshot (older updatedSeq) never overwrites a newer one. Sorted by seq. */
export function mergeEntry(list, e) {
  const i = list.findIndex((x) => x.entryId === e.entryId);
  if (i >= 0) {
    if (list[i].updatedSeq >= e.updatedSeq) return list;
    const next = list.slice();
    next[i] = e;
    return next;
  }
  return [...list, e].sort((a, b) => a.seq - b.seq);
}

export const mergeAll = (list, entries) => entries.reduce(mergeEntry, list);
export const maxUpdatedSeq = (list) => list.reduce((m, e) => Math.max(m, e.updatedSeq || 0), 0);

const short = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/** Sensitive cards (Touch ID, vault) can only be approved in the Boathouse app; the panel offers Deny and says so. */
export function approvalActions(b) {
  if (b.status !== 'pending') return [];
  const sensitive = b.strength === 'touchid' || !!b.vault;
  if (sensitive) return [{ resolution: 'deny', label: 'Deny' }];
  const out = [{ resolution: 'allow-once', label: 'Approve', primary: true }, { resolution: 'deny', label: 'Deny' }];
  if (b.remember) out.push({ resolution: 'always', label: b.remember });
  else if (b.grant) out.push({ resolution: 'always', label: 'Always allow' });
  if (b.chatScope) out.push({ resolution: 'always-chat', label: 'Always approve in this chat', hint: `Remembers ${b.chatScope} for this chat only` });
  return out;
}

const TONE = { approved: 'ok', auto_approved: 'ok', denied: 'bad', auto_blocked: 'bad' };
const RESOLVED = { approved: 'Approved', auto_approved: 'Approved automatically', denied: 'Denied', auto_blocked: 'Blocked', expired: 'Expired', skipped: 'Skipped' };

/** Transcript entries -> rows the panel draws. Thinking, tool noise and unknown kinds collapse or drop. */
export function toRows(entries) {
  const rows = [];
  for (const e of entries) {
    const b = e.body;
    switch (b.kind) {
      case 'user_message':
        rows.push({ id: e.entryId, type: 'user', plain: !!b.plain, text: b.text || (b.images?.length || b.attachments?.length ? '(attachment)' : '') });
        break;
      case 'assistant_text':
        if (b.held) break; // held proactive messages aren't shown until released
        rows.push({ id: e.entryId, type: 'agent', text: b.text, plain: !!b.plain, streaming: !!b.streaming, tag: b.tag });
        break;
      case 'thinking':
        if (b.streaming) rows.push({ id: e.entryId, type: 'status', text: 'Thinking…' });
        break;
      case 'tool_call':
        if (b.via) break; // ran inside another Bot's card
        rows.push({ id: e.entryId, type: 'tool', text: toolLine(b), running: b.status === 'running' });
        break;
      case 'approval':
        rows.push({ id: e.entryId, type: 'approval', approvalId: b.approvalId, title: b.presentation?.title || b.title, intent: b.intent, summary: short(b.presentation?.summary || b.summary, 400), detail: short(b.detail, 600), pending: b.status === 'pending', result: RESOLVED[b.status], tone: TONE[b.status] || '', actions: approvalActions(b), expiresAt: b.expiresAt });
        break;
      case 'error':
        rows.push({ id: e.entryId, type: 'error', text: b.message || b.text || 'Something went wrong.' });
        break;
    }
  }
  return rows;
}

function toolLine(b) {
  const input = b.input && typeof b.input === 'object' ? b.input : {};
  const what = input.action || input.url || input.command || input.query || '';
  return short(`${b.name}${what ? ' · ' + what : ''}`, 80);
}

/** A reply is being written (or a tool is running) for this chat. */
export const isBusy = (entries) => entries.some((e) => (e.body.kind === 'assistant_text' || e.body.kind === 'thinking') && e.body.streaming) || entries.some((e) => e.body.kind === 'tool_call' && (e.body.status === 'running'));

/** GET /api/approvals rows for one Bot, newest last, plus how many wait on each other Bot (for the picker's badge). */
export function approvalsByBot(pending, botId) {
  const others = {};
  const mine = [];
  for (const a of pending) {
    if (a.botId === botId || a.agentId === botId) mine.push(a);
    else others[a.botId] = (others[a.botId] || 0) + 1;
  }
  return { mine: mine.sort((a, b) => a.createdAt - b.createdAt), others };
}

/** Control state -> [tone, label]. Tones: off, ok, use, bad. Never the permission (amber) tone: that is for approval cards only. */
export function controlLabel(st) {
  if (!st.enabled) return ['off', 'Off'];
  if (!st.connected) return ['bad', 'Not connected'];
  if (st.stopped) return ['off', 'Stopped'];
  return st.controlling ? ['use', 'Controlling a tab'] : ['ok', 'Connected, ready'];
}

/** Tabs of the Boathouse group for the status list. `current` is the tab commands default to; `controlling` marks it as in use. */
export function tabRows(tabs, st) {
  return tabs.map((t) => {
    let host = '';
    try { host = new URL(t.url).hostname; } catch { /* about:blank etc. */ }
    return { id: t.id, windowId: t.windowId, title: t.title || host || 'New tab', host, favicon: t.favIconUrl || '', current: t.id === st.current, using: t.id === st.current && !!st.controlling };
  });
}

/** Bots for the picker: main first, then by name. Hidden/archived ones are left out unless it is the open chat. */
export function pickerBots(agents, openId) {
  return agents
    .filter((a) => a.kind === 'bot' && ((!a.hidden && !a.archived) || a.id === openId))
    .sort((a, b) => (b.isMain ? 1 : 0) - (a.isMain ? 1 : 0) || a.name.localeCompare(b.name));
}

export const eventsUrl = (server, ticket, agentId, since) =>
  `${server.replace(/\/+$/, '')}/events?agentId=${encodeURIComponent(agentId)}&since=${since || 0}&ticket=${encodeURIComponent(ticket)}`;

export const uuid = () => (globalThis.crypto?.randomUUID?.() ?? `m${Date.now()}${Math.random().toString(16).slice(2)}`);

/** Pending approvals per Bot id (every Bot, for the list's badge). */
export const pendingCounts = (pending) => pending.reduce((m, a) => { const id = a.botId || a.agentId; return id ? { ...m, [id]: (m[id] || 0) + 1 } : m; }, {});

const STATUS = { thinking: 'Thinking', working: 'Working', waiting: 'Needs your OK' };
/** One-word presence line for a Bot ('' when idle). */
export const statusLabel = (a) => STATUS[a?.status] ?? '';

// ---- color (ports of protocol botid.ts and iOS AgentBubble / ThemeSync; parity-tested against the TS original) ----
const isHex = (h) => typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h);
export const validHex = (h) => (isHex(h) ? h.toLowerCase() : '');
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const chans = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lumOf = (h) => { const [r, g, b] = chans(h).map((v) => toLin(v / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** WCAG contrast ratio of two #rrggbb colors (1 if either is unparseable). */
export function contrast(a, b) {
  if (!isHex(a) || !isHex(b)) return 1;
  const [x, y] = [lumOf(a), lumOf(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function oklab(hex) {
  const [r, g, b] = chans(hex).map((v) => toLin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab(L, a, b) {
  for (let k = 1; ; k -= 0.02) {
    const l = (L + 0.3963377774 * a * k + 0.2158037573 * b * k) ** 3, m = (L - 0.1055613458 * a * k - 0.0638541728 * b * k) ** 3, s = (L - 0.0894841775 * a * k - 1.291485548 * b * k) ** 3;
    const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (k > 0.001 && c.some((v) => v < -0.0005 || v > 1.0005)) continue;
    return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055)))).toString(16).padStart(2, '0')).join('');
  }
}
/** The owner's bubble fill from a Bot color, toned for a light or dark theme, plus AA text on it. null if the color is not #rrggbb. */
export function bubbleTone(hex, dark) {
  if (!isHex(hex)) return null;
  const lab = oklab(hex);
  const [lo, hi, ch] = dark ? [0.42, 0.62, 0.9] : [0.55, 0.8, 1];
  const bg = fromLab(Math.min(hi, Math.max(lo, lab[0])), lab[1] * ch, lab[2] * ch);
  const fg = contrast(bg, '#ffffff') >= 4.5 ? '#ffffff' : contrast(bg, '#14161a') >= 4.5 ? '#14161a' : '#000000';
  return { bg, fg };
}

const hexOf = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
/** a over b at weight t for a (iOS Theme.mix). */
const mixHex = (a, b, t) => { const x = chans(a), y = chans(b); return hexOf(x.map((v, i) => y[i] + (v - y[i]) * t)); };
const rgba = (h, a) => `rgba(${chans(h).join(',')},${a})`;
/** Readable text on an accent: the theme's preferred fg, else the other (ThemeSync.accentFg). */
export function accentFgOn(accent, preferDark) {
  const [ink, white] = ['#0b0d18', '#ffffff'];
  const pref = preferDark ? ink : white;
  return contrast(pref, accent) >= 4.5 ? pref : preferDark ? white : ink;
}

/** The server's theme/accent settings -> CSS custom properties, as iOS Appearance does: 'system' (or unknown) follows the OS between light and dark; accent 'default' is the theme's own, else the swatch for its base. */
export function resolveTheme(settings, systemDark) {
  const th = THEMES.find((t) => t.id === settings?.theme) ?? THEMES.find((t) => t.id === (systemDark ? 'dark' : 'light'));
  const sw = Object.hasOwn(ACCENTS, settings?.accent) ? ACCENTS[settings.accent] : null;
  const t = th.t;
  const accent = sw ? (th.dark ? sw.d : sw.l) : t.accent;
  const accentFg = sw ? accentFgOn(accent, th.dark) : t.accentFg;
  return {
    id: th.id, dark: th.dark, accent, accentFg,
    vars: {
      '--bg': t.bg, '--surface': t.surface, '--surface-2': t.surface2, '--surface-hover': t.surfaceHover, '--border': t.border, '--border-strong': t.borderStrong,
      '--text': t.text, '--text-2': t.text2, '--text-3': t.text3, '--accent': accent, '--accent-fg': accentFg, '--accent-soft': rgba(accent, th.dark ? 0.14 : 0.11),
      '--ok': t.ok, '--warn': t.warn, '--warn-soft': rgba(t.warn, th.dark ? 0.14 : 0.11), '--bad': t.bad, '--info': t.info, '--code-bg': t.codeBg,
      '--user-bubble': mixHex(accent, t.surface, 0.22), // iOS Theme.userBubble: no valid Bot color
    },
  };
}

// ---- Markdown -> node tree (no HTML anywhere: the DOM builder uses textContent only) ----
/** http, https and mailto only; anything else (javascript:, data:, relative) is not a link. */
export function safeUrl(u) {
  try { const x = new URL(String(u)); return ['http:', 'https:', 'mailto:'].includes(x.protocol) ? x.href : ''; } catch { return ''; }
}
const WORD = /[\p{L}\p{N}]/u;
const LINK = /\[((?:[^\[\]\\]|\\.)*)\]\(\s*<?([^\s)>]*)>?(?:\s+"[^"]*")?\s*\)/y;
const AUTO = /https?:\/\/[^\s<>"']+/y;

/** Inline Markdown -> nodes: {text}, {tag:'strong'|'em'|'a'|'code'|'br', ...}. Unterminated markers stay literal (streaming-safe). */
export function parseInline(s) {
  const out = [];
  let buf = '';
  const flush = () => { if (buf) { out.push({ text: buf }); buf = ''; } };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const prev = s[i - 1] ?? '';
    if (c === '\\' && i + 1 < s.length && /[\\`*_{}[\]()#+\-.!>~|<]/.test(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
    if (c === '\n') { flush(); out.push({ tag: 'br' }); i++; continue; }
    if (c === '`') {
      const run = /^`+/.exec(s.slice(i))[0];
      const end = s.indexOf(run, i + run.length);
      if (end > i + run.length) { flush(); out.push({ tag: 'code', text: s.slice(i + run.length, end).replace(/^ (.+) $/, '$1') }); i = end + run.length; continue; }
      buf += run; i += run.length; continue;
    }
    if (c === '*' || c === '_') {
      const d = s[i + 1] === c ? c + c : c;
      const end = s.indexOf(d, i + d.length);
      const inner = end > 0 ? s.slice(i + d.length, end) : '';
      const edge = c === '_' ? !(WORD.test(prev) || WORD.test(s[end + d.length] ?? '')) : true; // snake_case stays text
      if (inner && !/^\s|\s$/.test(inner) && edge && !(d.length === 1 && s[end + 1] === c)) { flush(); out.push({ tag: d.length === 2 ? 'strong' : 'em', kids: parseInline(inner) }); i = end + d.length; continue; }
      buf += c; i++; continue;
    }
    if (c === '[') {
      LINK.lastIndex = i;
      const m = LINK.exec(s);
      if (m) {
        const href = safeUrl(m[2]);
        if (href) { flush(); out.push({ tag: 'a', href, kids: parseInline(m[1]) }); } else buf += m[0];
        i += m[0].length; continue;
      }
    }
    if (c === 'h' && !WORD.test(prev)) {
      AUTO.lastIndex = i;
      const m = AUTO.exec(s);
      if (m) {
        const url = m[0].replace(/[.,;:!?)\]]+$/, '');
        const href = safeUrl(url);
        if (href) { flush(); out.push({ tag: 'a', href, kids: [{ text: url }] }); i += url.length; continue; }
      }
    }
    buf += c; i++;
  }
  flush();
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/;
const HEAD = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const starts = (l) => FENCE.test(l) || HEAD.test(l) || HR.test(l) || QUOTE.test(l) || ITEM.test(l);

/** Block Markdown -> nodes: p, h1-h6, ul/ol(li), blockquote, pre, hr. A single newline inside a paragraph is a line break (chat style). */
export function parseMarkdown(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    let m;
    if (!l.trim()) { i++; continue; }
    if ((m = FENCE.exec(l))) {
      const body = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${m[1][0]}{${m[1].length},}\\s*$`).test(lines[i])) body.push(lines[i++]);
      i++; // closing fence (an unterminated one, as while streaming, runs to the end)
      out.push({ tag: 'pre', text: body.join('\n'), lang: m[2] });
    } else if ((m = HEAD.exec(l))) { out.push({ tag: 'h' + m[1].length, kids: parseInline(m[2]) }); i++; }
    else if (HR.test(l)) { out.push({ tag: 'hr' }); i++; }
    else if (QUOTE.test(l)) {
      const q = [];
      while (i < lines.length && QUOTE.test(lines[i])) q.push(lines[i++].replace(QUOTE, ''));
      out.push({ tag: 'blockquote', kids: parseMarkdown(q.join('\n')) });
    } else if ((m = ITEM.exec(l))) {
      const base = m[1].length, ordered = /\d/.test(m[2]);
      const list = { tag: ordered ? 'ol' : 'ul', kids: [] };
      if (ordered && parseInt(m[2], 10) !== 1) list.start = parseInt(m[2], 10);
      while (i < lines.length && (m = ITEM.exec(lines[i])) && m[1].length < base + 2 && /\d/.test(m[2]) === ordered) {
        const body = [m[3]], off = m[1].length + m[2].length + 1; // text column of this item
        i++;
        const ind = (x) => /^ */.exec(x)[0].length;
        // continuation: indented lines, lazy text lines, and blank lines only when an indented line follows
        while (i < lines.length && (lines[i].trim() ? ind(lines[i]) >= off || !starts(lines[i]) : lines[i + 1]?.trim() && ind(lines[i + 1]) >= off)) { body.push(lines[i].slice(Math.min(off, ind(lines[i])))); i++; }
        const kids = parseMarkdown(body.join('\n'));
        list.kids.push({ tag: 'li', kids: kids[0]?.tag === 'p' ? [...kids[0].kids, ...kids.slice(1)] : kids });
        if (!lines[i]?.trim() && ITEM.test(lines[i + 1] ?? '')) i++; // loose list: one blank between items
      }
      out.push(list);
    } else {
      const p = [l];
      i++;
      while (i < lines.length && lines[i].trim() && !starts(lines[i])) p.push(lines[i++]);
      out.push({ tag: 'p', kids: parseInline(p.join('\n')) });
    }
  }
  return out;
}
