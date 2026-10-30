// First-run page: the Allow click is the user gesture Chrome needs to grant access to all sites.
const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);
const say = (text, cls = '') => { $('status').textContent = text; $('status').className = cls; };
const ctl = (msg) => api.runtime.sendMessage(msg).then((r) => { if (!r.ok) throw new Error(r.message); return r.message; });
$('allow').focus();

$('allow').onclick = async () => {
  $('allow').disabled = true;
  say('');
  try {
    if (!(await api.permissions.request({ origins: ['<all_urls>'] }))) throw new Error('Boathouse needs access to all sites to work in your tabs. Nothing was turned on. Click Allow to try again.');
    try {
      await ctl({ type: 'control:pair' });
      say('Boathouse can now use Chrome. You can close this tab.', 'ok');
    } catch (e) {
      if (!/isn't running/.test(e.message)) throw e;
      await ctl({ type: 'control:enable' }); // pairs by itself once Boathouse opens
      say('Allowed. Boathouse is not running yet; it will connect automatically when you open it. You can close this tab.', 'ok');
    }
    $('allow').hidden = true;
  } catch (e) {
    say(bhRedact(e.message), 'bad');
    $('allow').disabled = false;
    $('allow').focus();
  }
};

$('skip').onclick = (e) => { e.preventDefault(); window.close(); };
