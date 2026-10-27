const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);
for (const mode of ['page', 'selection']) {
  $(mode).onclick = async () => {
    $('s').textContent = 'Sending...';
    try {
      const r = await api.runtime.sendMessage({ type: 'send', mode, note: $('note').value });
      $('s').textContent = r.message;
    } catch { $('s').textContent = 'Could not send'; }
  };
}
$('opts').onclick = () => api.runtime.openOptionsPage();

// Chrome control: state, Stop/Resume, and the sites Boathouse may act on without asking.
const ctl = (msg) => api.runtime.sendMessage(msg).then((r) => { if (!r.ok) throw new Error(r.message); return r.message; });
const inSite = (host, sites) => sites.some((s) => host === s || host.endsWith('.' + s));
async function drawControl() {
  let st;
  try { st = await ctl({ type: 'control:status' }); } catch { return; }
  if (!st.enabled) return;
  $('cc').hidden = false;
  $('cs').textContent = !st.connected ? 'Not connected to Boathouse.' : st.stopped ? 'Stopped. Boathouse cannot act in Chrome.' : 'Connected.';
  $('stop').textContent = st.stopped ? 'Resume' : 'Stop';
  $('stop').onclick = async () => { await ctl({ type: 'control:stop', on: !st.stopped }); drawControl(); };
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { host = /^https?:$/.test(new URL(tab.url).protocol) ? new URL(tab.url).hostname : ''; } catch {}
  $('allow').parentElement.hidden = !host || !st.connected || !host.includes('.') || /^[\d.]+$/.test(host); // localhost and IPs can't be trusted
  $('host').textContent = host;
  $('allow').checked = inSite(host, st.sites);
  const save = async (sites) => { await ctl({ type: 'control:sites', sites }); drawControl(); };
  $('allow').onchange = () => save($('allow').checked ? [...st.sites, host] : st.sites.filter((s) => !(host === s || host.endsWith('.' + s))));
  $('sites').replaceChildren(...st.sites.map((s) => {
    const row = document.createElement('div');
    const x = document.createElement('button');
    x.textContent = '\u00d7';
    x.title = 'Remove ' + s;
    x.setAttribute('aria-label', 'Remove ' + s);
    x.onclick = () => save(st.sites.filter((v) => v !== s));
    row.append(s, x);
    return row;
  }));
}
drawControl();
