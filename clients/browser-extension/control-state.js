// Shared by the service worker (importScripts) and the options page: on by default once all-sites access is granted; an explicit stored false/true wins.
const effectiveControlEnabled = (stored, hasAllSites) => stored ?? hasAllSites;
// Chrome control needs all three; each user-gesture flow that turns it on requests them together.
const BH_CTL_PERMS = { permissions: ['debugger', 'tabGroups'], origins: ['<all_urls>'] };
