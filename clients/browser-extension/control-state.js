// Shared by the service worker (importScripts) and the options page: on by default once all-sites access is granted; an explicit stored false/true wins.
const effectiveControlEnabled = (stored, hasAllSites) => stored ?? hasAllSites;
// Chrome control needs these two optional grants (and the manifest-required debugger, which Chrome does not allow as optional); each user-gesture flow that turns it on requests them together.
// Everything requested here must be in the manifest's optional lists, or permissions.request fails with "Only permissions specified in the manifest may be requested."
const BH_CTL_PERMS = { permissions: ['tabGroups'], origins: ['<all_urls>'] };
