// Pure validators shared by the service worker (importScripts) and the node tests. Nothing here touches chrome.*.
// Why: pillScript runs in web pages and calls runtime.sendMessage, so a page-side context can reach onMessage; only {type:'stop'} may come from there.
const BH_PLAIN = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const BH_STR = (v, n) => typeof v === 'string' && v.length <= n;
const BH_ID = (v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);
const BH_NO_FIELDS = new Set(['test', 'stop', 'control:status', 'control:pair', 'control:pair-panel', 'control:enable', 'control:disable']);

/** Returns an error string when this message must not run, else null. extId/extBase: runtime.id and runtime.getURL(''). */
function bhCheckMessage(msg, sender, extId, extBase) {
  if (!BH_PLAIN(msg) || typeof msg.type !== 'string') return 'bad message';
  if (!BH_PLAIN(sender) || !extId || sender.id !== extId) return 'untrusted sender';
  const page = typeof sender.url === 'string' && sender.url.startsWith(extBase) && (sender.origin === undefined || sender.origin === extBase.replace(/\/$/, ''));
  if (!page) return msg.type === 'stop' ? null : 'not allowed from a web page'; // fail-safe: any context may stop control, nothing else
  switch (msg.type) {
    case 'control:stop': return typeof msg.on === 'boolean' ? null : 'bad message';
    // note cap matches the server capture schema (plugins/capture/index.ts)
    case 'control:offer': case 'control:unoffer': return Number.isInteger(msg.tabId) && msg.tabId >= 0 ? null : 'bad message';
    case 'send': return (msg.mode === 'page' || msg.mode === 'selection') && (msg.note === undefined || BH_STR(msg.note, 5000)) && (msg.agentId === undefined || BH_ID(msg.agentId)) ? null : 'bad message';
    case 'control:takeover': return BH_ID(msg.agentId) && typeof msg.on === 'boolean' ? null : 'bad message';
    case 'approve': return BH_STR(msg.id, 64) && typeof msg.ok === 'boolean' && (msg.allowSite === undefined || typeof msg.allowSite === 'boolean') ? null : 'bad message';
    default: return BH_NO_FIELDS.has(msg.type) ? null : 'unknown message';
  }
}

const BH_OPT = (v) => v === undefined || v === null;
const BH_REF = (v) => BH_OPT(v) || BH_STR(v, 16);
const BH_URL = (v) => BH_OPT(v) || (BH_STR(v, 2048) && /^https?:\/\//i.test(v));
const BH_TAB = (v) => BH_OPT(v) || Number.isInteger(v);
const BH_SLOT = (a) => BH_OPT(a.pdfUpload) ? BH_OPT(a.expectUrl) : typeof a.pdfUpload === 'string' && /^[\w-]{8,64}$/.test(a.pdfUpload) && typeof a.expectUrl === 'string' && BH_URL(a.expectUrl); // a PDF upload slot always comes with the url the server checked
const BH_COORD = (v) => BH_OPT(v) || (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite));
const BH_ARGS = {
  confirm: (a) => BH_STR(a.text ?? '', 2000) && BH_STR(a.site ?? '', 255),
  navigate: (a) => BH_URL(a.url) && BH_TAB(a.tabId),
  tab_new: (a) => BH_URL(a.url),
  tabs_list: () => true,
  tab_close: (a) => BH_TAB(a.tabId),
  tab_switch: (a) => BH_TAB(a.tabId),
  info: (a) => BH_TAB(a.tabId) && BH_REF(a.ref) && BH_COORD(a.coordinate),
  read_page: (a) => BH_TAB(a.tabId) && (BH_OPT(a.offset) || (Number.isInteger(a.offset) && a.offset >= 0)) && (BH_OPT(a.viewport_only) || typeof a.viewport_only === 'boolean') && (BH_OPT(a.query) || BH_STR(a.query, 200)) && BH_SLOT(a),
  get_text: (a) => BH_TAB(a.tabId) && BH_SLOT(a),
  screenshot: (a) => BH_TAB(a.tabId),
  click: (a) => BH_TAB(a.tabId) && BH_REF(a.ref) && BH_COORD(a.coordinate),
  type: (a) => BH_TAB(a.tabId) && BH_REF(a.ref) && (a.text === undefined || BH_STR(a.text, 100000)) && (BH_OPT(a.append) || typeof a.append === 'boolean'),
  key: (a) => BH_TAB(a.tabId) && BH_STR(a.keys, 64),
  handoff: (a) => BH_TAB(a.tabId),
  detect_gate: (a) => BH_TAB(a.tabId),
  scroll: (a) => BH_TAB(a.tabId) && BH_REF(a.ref) && BH_COORD(a.coordinate) && (a.direction === undefined || ['up', 'down', 'left', 'right'].includes(a.direction)) && (a.amount === undefined || Number.isFinite(a.amount)),
};

/** Returns an error string when a command frame from the server must not run, else null. */
function bhCheckCmd(cmd, args) {
  if (typeof cmd !== 'string' || !Object.hasOwn(BH_ARGS, cmd)) return 'unknown command';
  if (args !== undefined && args !== null && !BH_PLAIN(args)) return 'bad arguments';
  return BH_ARGS[cmd](args ?? {}) ? null : 'bad arguments';
}

/**
 * The server's `browsing` frame as the panel may store it: only known Bot ids, at most 8 short one-line steps each, a closed set of states.
 * Step text can carry a page-derived word (a host, a button label), so it is bounded here and drawn with textContent only.
 */
function bhCleanBrowsing(bots) {
  const out = {};
  if (!BH_PLAIN(bots)) return out;
  for (const id of Object.keys(bots).slice(0, 50)) {
    const b = bots[id];
    if (!BH_ID(id) || !BH_PLAIN(b)) continue;
    const steps = (Array.isArray(b.steps) ? b.steps : []).slice(-8).filter(BH_PLAIN).map((s) => ({
      id: String(s.id ?? '').slice(0, 40),
      text: String(s.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
      state: s.state === 'current' || s.state === 'error' ? s.state : 'done',
    }));
    out[id] = { held: b.held === true, at: Number.isFinite(b.at) ? b.at : 0, steps };
  }
  return out;
}

/** The handoff page's query (from Open in Chrome in the desktop app): a Bot id and an http(s) page. null when either is off. */
function bhParseHandoff(search) {
  const q = new URLSearchParams(search);
  const bot = q.get('bot'), url = q.get('url');
  if (!BH_ID(bot) || !BH_STR(url, 2048)) return null;
  try { if (!['http:', 'https:'].includes(new URL(url).protocol)) return null; } catch { return null; }
  return { bot, url };
}
