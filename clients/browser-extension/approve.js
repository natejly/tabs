// Asks the owner about one action. Closing this window, or doing nothing for 60 s, denies it.
const q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
$('t').textContent = q.get('text');
const site = q.get('site');
if (q.get('offer') === '1' && site) {
  $('site').hidden = false;
  $('site').textContent = 'Allow on ' + site;
  $('w').textContent = 'Allowing a site lets Boathouse act there without asking again (not for payments, sending or passwords).';
}
const answer = (ok, allowSite) => chrome.runtime.sendMessage({ type: 'approve', id: q.get('id'), ok, allowSite });
$('once').onclick = () => answer(true, false);
$('site').onclick = () => answer(true, true);
$('no').onclick = () => answer(false, false);
