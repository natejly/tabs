const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);
const LOCAL = 'http://localhost:4000';
const show = () => ($('custom').hidden = $('sel').value !== 'custom');
$('sel').onchange = show;

api.storage.local.get(['serverUrl', 'token', 'controlEnabled']).then(async ({ serverUrl = LOCAL, token = '', controlEnabled }) => {
  const granted = await api.permissions.contains(BH_CTL_PERMS);
  $('ctl').checked = effectiveControlEnabled(controlEnabled, granted) && granted;
  if (serverUrl !== LOCAL) { $('sel').value = 'custom'; $('custom').value = serverUrl; }
  $('token').value = token;
  show();
});

$('save').onclick = async () => {
  const serverUrl = ($('sel').value === 'custom' ? $('custom').value.trim() : LOCAL).replace(/\/+$/, '');
  try {
    const u = new URL(serverUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
    // Must run in the click handler (user gesture). localhost is already in host_permissions.
    if (u.origin !== LOCAL && u.hostname !== '127.0.0.1' && !(await api.permissions.request({ origins: [u.origin + '/*'] })))
      return ($('s').textContent = 'Permission for that server was denied.');
  } catch { return ($('s').textContent = 'Enter a valid http(s) URL.'); }
  const prev = (await api.storage.local.get('serverUrl')).serverUrl ?? LOCAL;
  if (prev !== serverUrl) await api.storage.local.remove('deviceToken'); // the side panel's chat device belongs to the server that minted it
  await api.storage.local.set({ serverUrl, token: $('token').value.trim() });
  $('s').textContent = 'Saved.';
};

$('test').onclick = async () => {
  $('s').textContent = 'Testing...';
  const r = await api.runtime.sendMessage({ type: 'test' });
  $('s').textContent = r.ok ? 'Connected: token accepted.' : r.message;
};

// Runs in the click handler (user gesture): the all-sites permission is only asked for when the owner turns this on.
$('ctl').onchange = async () => {
  if ($('ctl').checked && !(await api.permissions.request(BH_CTL_PERMS))) {
    $('ctl').checked = false;
    return ($('s').textContent = 'Boathouse needs access to all sites to use Chrome.');
  }
  await api.storage.local.set({ controlEnabled: $('ctl').checked });
  $('s').textContent = $('ctl').checked ? 'Boathouse can use Chrome. Save the token, then it connects.' : 'Boathouse can no longer use Chrome.';
};
