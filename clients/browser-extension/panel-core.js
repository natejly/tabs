// Pure logic for sidepanel.js (no DOM, no chrome.*), so node:test can run it. Entries are full snapshots: SSE and the transcript send the whole body each time.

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

/** A bot's own emoji, or '' when unset. The old '🤖' default (stored on existing installs) counts as unset. */
export const agentMark = (a) => { const e = String(a?.emoji ?? '').trim(); return e === '🤖' ? '' : e; };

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

const RESOLVED = { approved: 'Approved', auto_approved: 'Approved automatically', denied: 'Denied', auto_blocked: 'Blocked', expired: 'Expired', skipped: 'Skipped' };

/** Transcript entries -> rows the panel draws. Thinking, tool noise and unknown kinds collapse or drop. */
export function toRows(entries) {
  const rows = [];
  for (const e of entries) {
    const b = e.body;
    switch (b.kind) {
      case 'user_message':
        rows.push({ id: e.entryId, type: 'user', text: b.text || (b.images?.length || b.attachments?.length ? '(attachment)' : '') });
        break;
      case 'assistant_text':
        if (b.held) break; // held proactive messages aren't shown until released
        rows.push({ id: e.entryId, type: 'agent', text: b.text, streaming: !!b.streaming, tag: b.tag });
        break;
      case 'thinking':
        if (b.streaming) rows.push({ id: e.entryId, type: 'status', text: 'Thinking…' });
        break;
      case 'tool_call':
        if (b.via) break; // ran inside another Bot's card
        rows.push({ id: e.entryId, type: 'tool', text: toolLine(b), running: b.status === 'running' });
        break;
      case 'approval':
        rows.push({ id: e.entryId, type: 'approval', approvalId: b.approvalId, title: b.presentation?.title || b.title, intent: b.intent, summary: short(b.presentation?.summary || b.summary, 400), detail: short(b.detail, 600), pending: b.status === 'pending', result: RESOLVED[b.status], actions: approvalActions(b), expiresAt: b.expiresAt });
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

// Silence this long on /events means a dead socket (server pings every 15s; keep in step with SSE_STALL_MS in protocol).
export const STALL_MS = 45_000;

export const eventsUrl = (server, ticket, agentId, since) =>
  `${server.replace(/\/+$/, '')}/events?agentId=${encodeURIComponent(agentId)}&since=${since || 0}&ticket=${encodeURIComponent(ticket)}`;

export const uuid = () => (globalThis.crypto?.randomUUID?.() ?? `m${Date.now()}${Math.random().toString(16).slice(2)}`);
