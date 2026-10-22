const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);
for (const mode of ['page', 'selection']) {
  $(mode).onclick = async () => {
    $('s').textContent = 'Sending...';
    const r = await api.runtime.sendMessage({ type: 'send', mode, note: $('note').value });
    $('s').textContent = r.message;
  };
}
$('opts').onclick = () => api.runtime.openOptionsPage();
