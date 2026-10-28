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

// Chrome control: the on/off switch, state, Stop/Resume, and the sites Boathouse may act on without asking.
const ctl = (msg) => api.runtime.sendMessage(msg).then((r) => { if (!r.ok) throw new Error(r.message); return r.message; });
const inSite = (host, sites) => sites.some((s) => host === s || host.endsWith('.' + s));
const say = (text) => ($('msg').textContent = text);
const OPTIONS_HINT = 'Open options to paste a token for this server.';

// [dot class, label]
function stateOf(st) {
  if (!st.enabled) return ['', 'Off'];
  if (!st.connected) return ['bad', 'Not connected'];
  if (st.stopped) return ['', 'Stopped'];
  return st.controlling ? ['use', 'Controlling a tab'] : ['ok', 'Connected — ready'];
}

$('on').onchange = async () => {
  const want = $('on').checked;
  say('');
  try {
    if (!want) await ctl({ type: 'control:disable' });
    else {
      // In the click handler (user gesture): Chrome only shows this prompt now, not at install.
      if (!(await api.permissions.request({ origins: ['<all_urls>'] }))) throw new Error('Boathouse needs access to all sites to work in your tabs. Nothing was turned on.');
      const st = await ctl({ type: 'control:status' });
      if (st.local || !st.hasToken) await ctl({ type: 'control:pair' }); // local: pairs by itself; remote without a token: throws the options hint
      else await ctl({ type: 'control:enable' });
    }
  } catch (e) {
    $('on').checked = !want;
    say(e.message);
    if (e.message === OPTIONS_HINT) { const a = document.createElement('a'); a.href = '#'; a.textContent = ' Open options'; a.onclick = () => api.runtime.openOptionsPage(); $('msg').append(a); }
  }
  setTimeout(drawControl, 400); // the socket needs a moment to connect
};

async function drawControl() {
  let st;
  try { st = await ctl({ type: 'control:status' }); } catch { return; }
  $('on').checked = st.enabled;
  const [dot, label] = stateOf(st);
  $('dot').className = dot;
  $('label').textContent = label;
  $('cc').hidden = !st.enabled;
  if (!st.enabled) return;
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
    x.textContent = '×';
    x.title = 'Remove ' + s;
    x.setAttribute('aria-label', 'Remove ' + s);
    x.onclick = () => save(st.sites.filter((v) => v !== s));
    row.append(s, x);
    return row;
  }));
}
drawControl();
setInterval(drawControl, 3000); // popup stays open while a Bot works: keep the state line live
