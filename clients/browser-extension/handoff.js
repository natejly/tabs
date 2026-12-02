// Landing page for "Open in Chrome" from the Boathouse app. Chrome only opens a side panel from a click, so this page asks for one,
// then opens the panel on the same Bot and carries on to the page.
const h = bhParseHandoff(location.search);
const go = document.getElementById('go');
if (!h) {
  document.querySelector('h1').textContent = 'This link does not look right';
  go.hidden = true; document.getElementById('plain').hidden = true;
} else {
  document.getElementById('page').textContent = h.url;
  const leave = () => location.replace(h.url);
  go.onclick = async () => {
    try {
      await chrome.storage.local.set({ panelBot: h.bot }); // the panel lands on this Bot (it checks the id against the Bot list)
      const win = await chrome.windows.getCurrent();
      await chrome.sidePanel.open({ windowId: win.id });
    } catch (e) { /* the page still opens; the toolbar icon opens the panel */ }
    leave();
  };
  document.getElementById('plain').onclick = (e) => { e.preventDefault(); leave(); };
  go.focus();
}
