// Shared by the service worker (importScripts) and the options page: on by default once all-sites access is granted; an explicit stored false/true wins.
const effectiveControlEnabled = (stored, hasAllSites) => stored ?? hasAllSites;
// Chrome control needs these two optional grants (and the manifest-required debugger, which Chrome does not allow as optional); each user-gesture flow that turns it on requests them together.
// Everything requested here must be in the manifest's optional lists, or permissions.request fails with "Only permissions specified in the manifest may be requested."
const BH_CTL_PERMS = { permissions: ['tabGroups'], origins: ['<all_urls>'] };

// ---- "Using this tab": the owner's chat tab offered to the Bot (side panel chip, service worker offers) ----
const BH_OFFER_MS = 10 * 60 * 1000;
/** The host to show on the chip for an ordinary http(s) page; null for chrome://, the web store, extension pages, file:// and anything unparsable. */
function bhTabHost(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.hostname === 'chromewebstore.google.com' || (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'))) return null;
    return u.hostname;
  } catch { return null; }
}
/** offers: Map<tabId, offeredAt>. True while the offer is unexpired; an expired one is dropped. */
function bhOfferLive(offers, tabId, now) {
  const at = offers.get(tabId);
  if (at === undefined) return false;
  if (now - at > BH_OFFER_MS) { offers.delete(tabId); return false; }
  return true;
}
