// Pure logic for the side panel's page card and "Browsing now" card (no DOM, no chrome.*), so node:test can run it.
// Everything here treats tab titles, URLs and step text as data: bounded, one line, shown with textContent only.
const oneLine = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/** What the "this page" card shows for a Chrome tab. null for anything that is not an ordinary http(s) page (chrome://, the web store, file:, new tab). */
export function pageInfo(tab) {
  let u;
  try { u = new URL(tab?.url); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.hostname === 'chromewebstore.google.com' || (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'))) return null;
  const path = u.pathname === '/' ? '' : u.pathname;
  return {
    url: u.href.slice(0, 2000), key: u.origin + u.pathname + u.search, // key: the address without #fragment, for "already saved / watched"
    title: oneLine(tab.title, 200) || u.hostname, host: u.hostname.replace(/^www\./, ''), where: oneLine(u.hostname.replace(/^www\./, '') + path, 80),
    favicon: /^https?:\/\//i.test(tab.favIconUrl || '') ? tab.favIconUrl : '',
  };
}

/** The one fixed question "Ask about this page" sends. Page text never rides in it: the Bot reads the tab with its chrome tool, so the page arrives marked untrusted. */
export const ASK_TEXT = 'What is this page about? Give me the key points and anything I should watch out for.';

export const WATCH_EVERY = [{ id: 'hourly', label: 'Every hour', words: 'every hour' }, { id: 'daily', label: 'Every day', words: 'every day' }];
export const watchWords = (every) => WATCH_EVERY.find((w) => w.id === every)?.words ?? 'on a schedule';
/** The watch (from GET /api/page-watches) for this page, if any. */
export const watchFor = (watches, key) => (Array.isArray(watches) ? watches.find((w) => { try { const u = new URL(w.url); return u.origin + u.pathname + u.search === key; } catch { return false; } }) : undefined);

/** Plain words for a Bot's state (no slogans): Ready / Thinking / Working / Needs you. */
export const WORDS = { idle: 'Ready', thinking: 'Thinking', working: 'Working', waiting: 'Needs you' };
export const BROWSE_STALE_MS = 120_000;

/** Pending approvals of this Bot that are about Chrome (the chrome and browse tools). */
export const browseApproval = (pending, botId) => (Array.isArray(pending) ? pending : []).filter((a) => (a.botId === botId || a.agentId === botId) && (a.toolName === 'chrome' || a.toolName === 'browse')).sort((a, b) => a.createdAt - b.createdAt)[0];

/**
 * The browsing card's state for one Bot. `frame` is the service worker's `browsing` map ({[agentId]: {held, at, steps:[{id,text,state}]}}).
 * A step list older than BROWSE_STALE_MS no longer counts as browsing (the run ended or Chrome went quiet).
 */
export function browsingNow(frame, botId, now, ask) {
  const b = frame && typeof frame === 'object' ? frame[botId] : undefined;
  const held = !!b?.held;
  const fresh = !!b && Array.isArray(b.steps) && b.steps.length > 0 && now - (Number(b.at) || 0) < BROWSE_STALE_MS;
  const rows = (fresh ? b.steps : []).map((s) => ({ id: String(s.id), text: oneLine(s.text, 120), state: held && s.state === 'current' ? 'paused' : s.state === 'current' ? 'current' : s.state === 'error' ? 'error' : 'done' }));
  if (ask && !held) rows.push({ id: 'ask:' + ask.approvalId, text: oneLine(ask.summary || ask.title || 'Wants to continue', 120), state: 'waiting' });
  return { active: fresh || (held && !!b) || !!ask, held, rows };
}

/** Engine mood for a Bot: waiting on you, working in Chrome, or its own status. You holding the wheel is calm. */
export function moodOf(agent, { held = false, needsYou = false, browsing = false } = {}) {
  if (held) return 'idle';
  if (needsYou || agent?.status === 'waiting') return 'waiting';
  if (browsing || agent?.status === 'working') return 'working';
  return agent?.status === 'thinking' ? 'thinking' : 'idle';
}
export const wordOf = (mood, held) => (held ? 'You have the wheel' : WORDS[mood] ?? WORDS.idle);

/** Status line under the Bot's name: the state word, then what it is doing when it is browsing. */
export function statusLine(mood, held, rows) {
  const cur = rows.find((r) => r.state === 'current' || r.state === 'waiting');
  return held ? 'You have the wheel' : cur && mood !== 'idle' ? `${WORDS[mood]}. ${cur.text}` : WORDS[mood];
}
