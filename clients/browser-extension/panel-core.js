// Pure logic for sidepanel.js (no DOM, no chrome.*), so node:test can run it. Entries are full snapshots: SSE and the transcript send the whole body each time.
import { ACCENTS, RENAMED_THEMES, THEMES } from './themes.js';
import { APPROVAL_ALWAYS_LABEL, APPROVAL_CHAT_LABEL, APPROVAL_WAITING, answeringStartedAt, approvalTitle, chatScopeHint, grantHint, lastActivityAt, statusBots, statusClock, statusPaused, stripInjected, toolLabel, typingBots } from './display.js';

export { APPROVAL_WAITING };
/** Opens the desktop app on whatever it showed. */
export const OPEN_APP_URL = 'boathouse://open';
/** Deep link to one Bot's chat; a missing or odd id falls back to plain open. */
export const chatUrl = (id) => (typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? `boathouse://chat/${id}` : OPEN_APP_URL);

const KIND_LABEL = { pdf: 'PDF', docx: 'Document', xlsx: 'Spreadsheet', pptx: 'Slides', csv: 'CSV', image: 'Image', text: 'Text' };
/** Kinds the server can picture (Quick Look on macOS). */
const OFFICE = new Set(['pdf', 'docx', 'xlsx', 'pptx']);
const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** "Slides · 12 p" / "CSV · 1.2 KB" for an attachment chip. */
export const attachmentLabel = (a) => `${KIND_LABEL[a.kind] || 'File'} · ${a.pages ? `${a.pages} p` : fmtSize(Number(a.size) || 0)}`;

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

// Field values keep their line breaks (the server already sanitized them); dd is pre-wrap.
const lines = (s, n) => { const t = String(s ?? '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const short = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/** A bot's own emoji, or '' when unset. The old '🤖' default (stored on existing installs) counts as unset. */
export const agentMark = (a) => { const e = String(a?.emoji ?? '').trim(); return e === '🤖' ? '' : e; };

/** Sensitive cards (Touch ID, vault) can only be approved in the Tabs app; the panel offers Deny and says so. */
export function approvalActions(b, bot = '') {
  if (b.status !== 'pending' || !b.actionHash) return []; // no hash = a card from before the upgrade: the server would refuse any answer
  const sensitive = b.strength === 'touchid' || !!b.vault;
  if (sensitive) return [{ resolution: 'deny', label: 'Deny' }];
  const out = [{ resolution: 'allow-once', label: 'Approve', primary: true }, { resolution: 'deny', label: 'Deny' }];
  if (b.remember) out.push({ resolution: 'always', label: b.remember });
  else if (b.grant) out.push({ resolution: 'always', label: APPROVAL_ALWAYS_LABEL, hint: grantHint(b, bot) });
  if (b.chatScope) out.push({ resolution: 'always-chat', label: APPROVAL_CHAT_LABEL, hint: chatScopeHint(b) });
  return out;
}

const TONE = { approved: 'ok', auto_approved: 'ok', denied: 'bad', auto_blocked: 'bad' };
const RESOLVED = { approved: 'Approved', auto_approved: 'Approved automatically', denied: 'Denied', auto_blocked: 'Blocked', expired: 'Expired', skipped: 'Skipped' };

/** The emoji on a message, each once. A Bot's reaction can be its whole reply, so a message must show it. */
const reactionsOf = (b) => [...new Set((b.reactions || []).map((r) => r.emoji))];

/** Transcript entries -> rows the panel draws. Thinking, tool noise and unknown kinds collapse or drop. */
export function toRows(entries, bot = '', now = Date.now()) {
  const rows = [];
  for (const e of entries) {
    const b = e.body;
    switch (b.kind) {
      case 'user_message':
        rows.push({ id: e.entryId, type: 'user', plain: !!b.plain, text: stripInjected(b.text || '') || (b.images?.length && !b.attachments?.length ? '(attachment)' : ''), files: (b.attachments || []).map((a) => ({ id: a.id, name: short(a.name, 60), label: attachmentLabel(a), office: OFFICE.has(a.kind) })), reactions: reactionsOf(b) });
        break;
      case 'assistant_text':
        if (b.held) break; // held proactive messages aren't shown until released
        { const text = stripInjected(b.text); if (!text.trim() && !b.reactions?.length) break; // an empty bubble: above the status line while it streams, or a finished one that was blanked
          rows.push({ id: e.entryId, type: 'agent', text, plain: !!b.plain, streaming: !!b.streaming, tag: b.tag, reactions: reactionsOf(b) }); }
        break;
      case 'tool_call':
        // Simple mode (desktop Chat.tsx): a running or finished step is the status line's job, so only a failed one stays as a row.
        if (b.via || b.status !== 'error') break; // via: ran inside another Bot's card
        rows.push({ id: e.entryId, type: 'tool', failed: true, text: short(toolLabel(b.name, b.input) + (b.input?.action ? ' · ' + b.input.action : ''), 80) });
        break;
      case 'approval': {
        const intent = short(b.intent, 400);
        const sum = short(b.presentation?.summary || b.summary, 400);
        const fields = (b.presentation?.fields || []).slice(0, 6).map((f) => ({ label: short(f.label, 40), value: lines(f.value, 300) }));
        const detail = short(b.detail, 600);
        const st = b.status === 'pending' && b.expiresAt && b.expiresAt <= now ? 'expired' : b.status; // display only; the server is authoritative
        rows.push({
          id: e.entryId, type: 'approval', approvalId: b.approvalId, title: approvalTitle({ title: b.presentation?.title || b.title, toolName: b.toolName }, bot),
          intent, summary: sum && sum !== intent ? sum : '', fields, detail: !fields.length && detail && detail !== sum && detail !== intent ? detail : '',
          pending: st === 'pending', result: RESOLVED[st], tone: TONE[st] || '', actions: approvalActions({ ...b, status: st }, bot), expiresAt: b.expiresAt, actionHash: b.actionHash,
          stale: st === 'pending' && !b.actionHash,
        });
        break;
      }
      case 'widget':
        if (b.type !== 'claude-code.session') rows.push({ id: e.entryId, type: 'card', title: short(b.fallback, 90) || 'Card' });
        break;
      case 'artifact': case 'document':
        rows.push({ id: e.entryId, type: 'card', title: short(b.title, 90) || 'Document' });
        break;
      case 'error':
        rows.push({ id: e.entryId, type: 'error', text: b.message || b.text || 'Something went wrong.' });
        break;
    }
  }
  return rows;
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

/** Why the control socket last closed, in plain words ('' when there is nothing useful to say). */
export function closeReason(c) {
  if (c.code === 4401) return 'Tabs rejected this browser\'s token (' + (c.reason || 'unauthorized') + '). Open options to pair again';
  if (c.code === 4002) return 'Another browser is connected';
  if (c.code === 4000) return 'another browser took over';
  return c.reason || '';
}

/** Control state -> [tone, label]. Tones: off, ok, use, bad. Never the permission (amber) tone: that is for approval cards only. */
export function controlLabel(st) {
  if (!st.enabled) return ['off', 'Off'];
  if (st.granted === false) return ['bad', 'Needs permission, turn on the switch']; // stored on, but Chrome dropped the permissions
  if (!st.connected) return ['bad', st.lastClose ? 'Not connected' + (closeReason(st.lastClose) ? ': ' + closeReason(st.lastClose) : '') : 'Not connected'];
  if (st.stopped) return ['off', 'Stopped'];
  return st.controlling ? ['use', 'Controlling a tab'] : ['ok', 'Connected, ready'];
}

/** Tabs of the Tabs group for the status list. `current` is the tab commands default to; `controlling` marks it as in use. */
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

/** Composer mode from an agent; Shift+Tab cycles normal -> plan -> skip -> normal. modePatch is the PATCH body. Same semantics as desktop commands.ts. */
export const agentMode = (a) => (a?.planMode ? 'plan' : a?.skipPermissions ? 'skip' : 'normal');
export const nextMode = (m) => (m === 'normal' ? 'plan' : m === 'plan' ? 'skip' : 'normal');
export const modePatch = (m) => ({ planMode: m === 'plan', skipPermissions: m === 'skip' });
/** Entering Skip asks once per chat session (mirrors desktop skipOk); `ok` is a Set of session ids. */
export const skipNeedsConfirm = (next, ok, sessionId) => next === 'skip' && !ok.has(sessionId);
export const MODE_LABEL = { normal: '', plan: 'Plan', skip: 'Skip permissions' };
/** Plain Shift+Tab, not mid-IME. */
export const isModeKey = (e) => e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing;

// Silence this long on /events means a dead socket (server pings every 15s; keep in step with SSE_STALL_MS in protocol).
export const STALL_MS = 45_000;
export const retryDelay = (n) => Math.min(1000 * 2 ** n, 30000);
// Probe after a backoff delay; on a network error report it and try again (auth errors go to onErr only, so they can't loop).
export function retrying({ probe, live, onOk, onErr, isAuth, next, wait = setTimeout }) {
  const go = () => wait(() => live() && probe().then(onOk, (e) => { onErr(e); if (!isAuth(e)) go(); }), next());
  go();
}

// activity=1 opts in to the `activity` channel (the narrated status line); the server only sends it to clients that ask.
export const eventsUrl = (server, ticket, agentId, since) =>
  `${server.replace(/\/+$/, '')}/events?agentId=${encodeURIComponent(agentId)}&since=${since || 0}&activity=1&ticket=${encodeURIComponent(ticket)}`;

export const uuid = () => (globalThis.crypto?.randomUUID?.() ?? `m${Date.now()}${Math.random().toString(16).slice(2)}`);

/** Pending approvals per Bot id (every Bot, for the list's badge). */
export const pendingCounts = (pending) => pending.reduce((m, a) => { const id = a.botId || a.agentId; return id ? { ...m, [id]: (m[id] || 0) + 1 } : m; }, {});

/** An `agent` frame replaces that Bot in the list (every Bot's frame rides the open stream); an unknown id is added. */
export const mergeAgent = (list, a) => (a && typeof a.id === 'string' ? (list.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? a : x)) : [...list, a]) : list);

/** An `activity` frame ({agentId, line|null}) -> the open Bot's line: undefined = not for this Bot (keep the current one). */
export const activityFor = (frame, botId) => (frame && frame.agentId === botId ? (typeof frame.line === 'string' ? frame.line : null) : undefined);

/** Port of desktop lib/visibility.ts presenceLine/isStockAck: a stock "On it" line says nothing, so the label falls back to "Thinking". */
const STOCK_ACK = new Set(['on it', 'on it, checking now', 'working on it', 'working on it in the main chat', 'checking now']);
const isStockAck = (t) => { const parts = t.replace(/\s+/g, ' ').trim().split(/(?<=[.!])\s+/).map((x) => x.replace(/[.!…]+$/u, '').trim().toLowerCase()).filter(Boolean); return parts.length > 0 && parts.every((x) => STOCK_ACK.has(x)); };
export const activityLabel = (line) => { const l = typeof line === 'string' ? line.trim() : ''; return !l || isStockAck(l) ? '' : l.replace(/[.…]{3}$|…$/u, '').trimEnd(); };

/** Which working indicator the chat shows, as desktop Chat.tsx (simple mode): the typing dots while reply text streams, the shimmering status line before the first token or between steps, nothing while an approval card waits (the card is the thing to look at) or once the reply is done.
 *  With the stream down both collapse into one "Waiting for connection" line. Statuses and clock come from the same shared source as the Mac app (display.js: typing.ts, statusClock.ts). */
export function workingState({ agent, entries, activity, offline = false, lastEvent, shownAt, now = Date.now() }) {
  const off = { typing: false, status: false, label: '', suffix: '', spoken: '', offline: false, mood: 'thinking' };
  if (!agent || (agent.status ?? 'idle') === 'idle') return off;
  const ids = [agent.id];
  const typingNow = typingBots(ids, entries).length > 0, statusNow = statusBots(ids, entries).length > 0;
  const status = (offline ? typingNow || statusNow : statusNow) && !statusPaused(entries);
  const typing = !offline && typingNow;
  const clock = statusClock({ now, turnStart: answeringStartedAt(entries, agent.answering), lastActivity: lastActivityAt(entries, undefined, lastEvent), shownAt, offline });
  const label = clock.replace || activityLabel(activity) || 'Thinking';
  return { typing, status, label, suffix: clock.replace ? '' : clock.suffix, spoken: clock.spoken ? `${label}. ${clock.spoken}` : label, offline: !!clock.replace, mood: agent.status === 'working' ? 'working' : 'thinking' };
}

/** The Bot as the header shows it: a reply being drafted before the server's status catches up still reads Thinking (desktop Chat.tsx `presence`). */
export const livePresence = (a, entries) => (a && (a.status ?? 'idle') === 'idle' && entries.some((e) => e.body.kind === 'assistant_text' && e.body.streaming) ? { ...a, status: 'thinking' } : a);

const STATUS = { thinking: 'Thinking', working: 'Working', waiting: 'Needs you' };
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
  const id = Object.hasOwn(RENAMED_THEMES, settings?.theme) ? RENAMED_THEMES[settings.theme] : settings?.theme;
  const th = THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === (systemDark ? 'dark' : 'light'));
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

/** Server/exception text for the UI: only short single-line plain text; anything blob-like becomes a fixed sentence. */
export const shortError = (m) => (typeof m === 'string' && m.length < 100 && !/[{\n]/.test(m) && m.trim() ? m : "Couldn't do that. Try again.");
