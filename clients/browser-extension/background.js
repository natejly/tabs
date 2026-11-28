// All network access lives here. Token is in chrome.storage.local.
importScripts('redact.js', 'control-state.js', 'msg-guard.js', 'control.js');
const api = typeof browser !== 'undefined' ? browser : chrome;
const SOURCE = /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent) ? 'safari' : 'chrome';

async function post(payload) {
  const { serverUrl = 'http://localhost:4000', token = '' } = await api.storage.local.get(['serverUrl', 'token']);
  if (!token) throw new Error('No capture token. Open the extension options.');
  const res = await fetch(serverUrl.replace(/\/+$/, '') + '/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ source: SOURCE, ...payload }),
  });
  if (res.status === 401) throw new Error('Token rejected (401). Check the token in options.');
  if (res.status === 400 && payload.__test) return 'ok';
  if (!res.ok) throw new Error('Server said ' + res.status);
  return 'Sent.';
}

// Runs inside the page. Must be self-contained.
function extract() {
  const el = document.querySelector('article') || document.querySelector('main') || document.body;
  const text = (el ? el.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 1024 * 1024);
  return { title: document.title, url: location.href, selection: String(getSelection()), text };
}

async function sendTab(tab, mode, note, agentId) {
  const [{ result }] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: extract });
  if (mode === 'selection') {
    if (!result.selection.trim()) throw new Error('Nothing selected.');
    return post({ kind: 'selection', url: result.url, title: result.title, text: result.selection, note, agentId });
  }
  return post({ kind: 'page', url: result.url, title: result.title, text: result.text, note, agentId }); // agentId: the Bot whose Library gets it (the panel's Save to Library); the server falls back to the capture target
}

async function activeTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
}

api.runtime.onMessage.addListener((msg, sender, reply) => {
  const bad = bhCheckMessage(msg, sender, api.runtime.id, api.runtime.getURL('')); // before anything runs
  if (bad) { reply({ ok: false, message: bad }); return false; }
  (async () => {
    const c = controlMessage(msg, sender);
    if (c) return c;
    if (msg.type === 'send') return sendTab(await activeTab(), msg.mode, msg.note, msg.agentId);
    // Empty body: valid token -> 400, bad token -> 401.
    if (msg.type === 'test') return post({ __test: true, kind: 'bad' });
    throw new Error('unknown message');
  })().then((m) => reply({ ok: true, message: m }), (e) => reply({ ok: false, message: bhRedact(e.message) }));
  return true;
});

// Toolbar icon opens the side panel (popup.html is gone; its controls live in the panel).
api.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
// sidePanel.open needs the user gesture the command carries, so no await before it.
api.commands.onCommand.addListener((name, tab) => {
  if (name === 'open-side-panel' && tab) api.sidePanel.open({ windowId: tab.windowId }).catch((e) => console.error('Boathouse side panel:', bhRedact(e.message)));
});

api.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') api.tabs.create({ url: api.runtime.getURL('onboarding.html') }); // first run: the one Allow click (Chrome needs a gesture for all-sites access)
  for (const [id, title, contexts] of [
    ['page', 'Send page to Boathouse', ['page']],
    ['selection', 'Send selection to Boathouse', ['selection']],
    ['link', 'Send link to Boathouse', ['link']],
  ]) api.contextMenus.create({ id, title, contexts });
});

api.contextMenus.onClicked.addListener(async (info, tab) => {
  try {
    if (info.menuItemId === 'link') await post({ kind: 'link', url: info.linkUrl, title: info.linkUrl });
    else await sendTab(tab, info.menuItemId, '');
    api.action.setBadgeText({ text: 'OK' });
  } catch (e) {
    api.action.setBadgeText({ text: '!' });
    console.error('Boathouse capture:', bhRedact(e.message));
  }
  setTimeout(updateBadge, 3000);
});
